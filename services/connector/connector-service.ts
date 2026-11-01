import { prisma } from "@/database/client";
import { logger } from "@/services/audit/logger";
import { completedAtForStatus } from "@/services/print-jobs/status-utils";
import { z } from "zod";
import {
  upsertPrinterFromDiscovery,
  updatePrinterTelemetry,
} from "@/services/printers/printer-service";
import {
  deriveStablePrinterIdentity,
  extractSupportedFileTypes,
  isNonPrinterHardware,
  isSupportedPrinterHeartbeat,
  mapHeartbeatConnectionType,
  type HeartbeatPrinterPayload,
} from "@/services/connector/printer-heartbeat-utils";
import { randomBytes } from "node:crypto";
import { createSignedFileUrl, checkFileExists } from "@/services/storage/supabase-storage";

export async function verifyOrganizationApiKey(key: string) {
  const apiKey = await prisma.organizationApiKey.findUnique({
    where: { key },
    include: { organization: true },
  });

  if (!apiKey || (apiKey.expiresAt && apiKey.expiresAt < new Date())) {
    return null;
  }

  // Do not block high-frequency connector polling on telemetry writes.
  void prisma.organizationApiKey
    .update({
      where: { id: apiKey.id },
      data: { lastUsedAt: new Date() },
    })
    .catch((error) => logger.warn("CONNECTOR_API_KEY_TOUCH_FAILED", { error: error.message }));

  return { organization: apiKey.organization, apiKeyId: apiKey.id };
}

export async function createOrganizationApiKey(organizationId: string, name: string) {
  const key = `fluxa_${randomBytes(32).toString("hex")}`;

  return prisma.organizationApiKey.create({
    data: {
      organizationId,
      name,
      key,
    },
  });
}

const registerPrinterSchema = z.object({
  name: z.string(),
  macAddress: z.string(),
  ipAddress: z.string().optional(),
  brand: z.string().optional(),
  model: z.string().optional(),
});

export async function registerPrinter(organizationId: string, data: any) {
  const validated = registerPrinterSchema.parse(data);
  if (isNonPrinterHardware(validated)) {
    throw new Error(`Device "${validated.name}" is a non-printer peripheral and cannot be registered as a printer.`);
  }
  return upsertPrinterFromDiscovery(organizationId, validated);
}

const compositeHeartbeatSchema = z.object({
  connectorId: z.string(),
  hostname: z.string().optional(),
  ipAddress: z.string().optional(),
  version: z.string().optional(),
  status: z.enum(["ONLINE", "OFFLINE", "STARTING", "ERROR", "DEGRADED"]),
  printers: z.array(z.object({
    name: z.string().optional(),
    macAddress: z.string().optional(),
    connectionType: z.enum(["USB", "WIFI", "ETHERNET", "BLUETOOTH", "IPP", "NETWORK_IP", "CLOUD"]).optional(),
    brand: z.string().optional(),
    model: z.string().optional(),
    ipAddress: z.string().optional(),
    discoveryId: z.string().optional(),
    status: z.enum(["ONLINE", "OFFLINE", "BUSY", "ERROR", "MAINTENANCE", "PAUSED"]),
    health: z.enum(["GOOD", "WARNING", "CRITICAL", "UNKNOWN"]).optional(),
    inkLevel: z.any().optional(),
    capabilities: z.object({
      protocol: z.string().optional(),
      port: z.number().int().optional(),
      resourcePath: z.string().optional(),
      secure: z.boolean().optional(),
      documentFormats: z.array(z.string()).optional(),
      bluetoothClassMajor: z.number().int().optional(),
      bluetoothHasRenderService: z.boolean().optional(),
      serviceUuids: z.array(z.string()).optional(),
    }).optional(),
  })),
});

export async function processCompositeHeartbeat(organizationId: string, apiKeyId: string, data: any) {
  const validated = compositeHeartbeatSchema.parse(data);

  // 1. Update Connector Health (find by apiKeyId or validated.connectorId)
  let connector = await prisma.connector.findFirst({
    where: {
      organizationId,
      OR: [
        { apiKeyId },
        { id: validated.connectorId },
      ],
    },
  });

  if (connector) {
    connector = await prisma.connector.update({
      where: { id: connector.id },
      data: {
        status: validated.status,
        lastSeenAt: new Date(),
        hostname: validated.hostname,
        ipAddress: validated.ipAddress,
        version: validated.version,
        apiKeyId,
      },
    });
  } else {
    connector = await prisma.connector.create({
      data: {
        id: validated.connectorId,
        organizationId,
        name: validated.hostname || `Connector-${validated.connectorId.slice(0, 8)}`,
        status: validated.status,
        hostname: validated.hostname,
        ipAddress: validated.ipAddress,
        version: validated.version,
        apiKeyId,
      },
    });
  }

  // A full connector heartbeat is a snapshot: printers previously attached to
  // this connector but absent from it are no longer live.
  const validPrinters: HeartbeatPrinterPayload[] = validated.printers
    .filter((printer) => isSupportedPrinterHeartbeat(printer))
    .filter((printer) => deriveStablePrinterIdentity(printer) !== null);

  if (validated.printers.length > validPrinters.length) {
    logger.warn("HEARTBEAT_PRINTER_REJECTED", {
      connectorId: connector.id,
      rejectedCount: validated.printers.length - validPrinters.length,
    });
  }

  if (validated.status === "OFFLINE" || validPrinters.length === 0) {
    await prisma.printer.updateMany({
      where: {
        connectorId: connector.id,
        status: { in: ["ONLINE", "BUSY", "PAUSED"] },
      },
      data: { status: "OFFLINE" },
    });
  } else {
    const activeIds = validPrinters
      .map((p) => deriveStablePrinterIdentity(p))
      .filter((id): id is string => Boolean(id));
    const activeNames = validPrinters.map((p) => p.name).filter(Boolean) as string[];
    await prisma.printer.updateMany({
      where: {
        connectorId: connector.id,
        status: { in: ["ONLINE", "BUSY", "PAUSED"] },
        ...(activeIds.length ? { macAddress: { notIn: activeIds } } : {}),
        ...(activeNames.length ? { name: { notIn: activeNames } } : {}),
      },
      data: { status: "OFFLINE" },
    });
  }

  // 2. Update Printer Telemetry
  for (const p of validPrinters) {
    try {
      const stableIdentity = deriveStablePrinterIdentity(p);
      if (!stableIdentity) continue;

      const printer = await upsertPrinterFromDiscovery(organizationId, {
        name: p.name || stableIdentity,
        macAddress: stableIdentity,
        connectionType: mapHeartbeatConnectionType(p.connectionType, p.capabilities?.protocol),
        brand: p.brand,
        model: p.model,
        ipAddress: p.ipAddress,
        driver: p.capabilities?.protocol,
        supportedFileTypes: extractSupportedFileTypes(p),
      });

      await prisma.printer.update({
        where: { id: printer.id },
        data: {
          status: p.status as any,
          health: p.health as any,
          lastSeenAt: new Date(),
          connectorId: connector.id,
          inkLevel: p.inkLevel as any,
          ...(p.ipAddress ? { ipAddress: p.ipAddress } : {}),
        },
      });
    } catch (e: any) {
      logger.error("HEARTBEAT_PRINTER_UPDATE_FAILED", {
        printerIdentity: deriveStablePrinterIdentity(p) || p.name || "unknown",
        error: e?.message || String(e),
      });
    }
  }

  return connector;
}

const heartbeatSchema = z.object({
  macAddress: z.string(),
  status: z.enum(["ONLINE", "OFFLINE", "BUSY", "ERROR", "MAINTENANCE"]),
  health: z.enum(["GOOD", "WARNING", "CRITICAL", "UNKNOWN"]).optional(),
  inkLevel: z.any().optional(),
});

export async function printerHeartbeat(organizationId: string, data: any) {
  const validated = heartbeatSchema.parse(data);

  const printer = await prisma.printer.findUnique({
    where: {
      organizationId_macAddress: {
        organizationId,
        macAddress: validated.macAddress,
      },
    },
  });

  if (!printer) throw new Error("Printer not registered");

  return updatePrinterTelemetry(printer.id, validated);
}

export async function getPendingJobsForPrinter(organizationId: string, macAddress: string) {
  const printer = await prisma.printer.findUnique({
    where: {
      organizationId_macAddress: {
        organizationId,
        macAddress,
      },
    },
  });

  if (!printer) return [];

  return prisma.printJob.findMany({
    where: {
      printerId: printer.id,
      status: "PRINTING",
    },
    include: { files: true },
  });
}

export async function getPendingJobsForOrganization(organizationId: string, connectorId?: string) {
  const jobs = await prisma.printJob.findMany({
    where: {
      organizationId,
      OR: [
        // Stage 1 Cloud Delivery: jobs ready for delivery to terminal regardless of printer online state
        { 
          status: { in: ["RELEASED", "WAITING_FOR_PRINTER"] as const },
          OR: [
            { printerId: null },
            {
              printer: {
                organizationId,
                OR: [
                  ...(connectorId ? [{ connectorId }] : []),
                  { connectorId: null }
                ]
              }
            }
          ]
        },
        // In-flight jobs actively claimed or processing on this connector
        { 
          status: { in: ["CLAIMED", "PROCESSING", "PRINT_SUBMITTED", "PRINTING"] },
          ...(connectorId ? {
            OR: [
              { claimedByConnectorId: connectorId },
              { printer: { connectorId } }
            ]
          } : {}),
          OR: [
            { claimExpiresAt: { lt: new Date() } },
            ...(connectorId ? [{ claimedByConnectorId: connectorId }] : [])
          ]
        }
      ]
    },
    include: {
      files: true,
      printer: true,
    },
    orderBy: { createdAt: "asc" },
  });

  const eligibleJobs: any[] = [];

  for (const job of jobs) {
    if (!job.files || job.files.length === 0) {
      logger.warn("JOB_DISCOVERY_EXCLUDED", { jobId: job.id, reason: "no_files" });
      continue;
    }

    // Process files for this job
    const filesWithUrls: any[] = [];
    let allFilesValid = true;

    for (const file of job.files) {
      if (!file.storageKey || !file.checksumSha256 || !file.storageVerifiedAt) {
        logger.error("CONNECTOR_FILE_MISSING", { 
          jobId: job.id, 
          fileId: file.id,
          reason: "missing_storage_key",
          organizationId
        });
        allFilesValid = false;
        break;
      }

      try {
        // Fast local HMAC URL generation with fileId and jobId for unambiguous resolution
        const url = await createSignedFileUrl(file.storageKey, 3600, { fileId: file.id, jobId: job.id });
        
        filesWithUrls.push({
          id: file.id,
          fileName: file.fileName,
          fileSize: file.fileSize,
          mimeType: file.mimeType,
          checksumSha256: file.checksumSha256,
          storageKey: file.storageKey,
          url
        });
      } catch (e: any) {
        logger.error("CONNECTOR_SIGNED_URL_FAILED", {
          jobId: job.id,
          fileId: file.id,
          error: e.message,
          organizationId
        });
        allFilesValid = false;
        break;
      }
    }

    if (allFilesValid && filesWithUrls.length > 0) {
      logger.info("JOB_DISCOVERED", { 
        jobId: job.id, 
        organizationId,
        printerId: job.printerId,
      });

      eligibleJobs.push({
        id: job.id,
        title: job.title,
        status: job.status,
        copies: job.copies,
        color: job.color,
        duplex: job.duplex,
        pageCount: job.pageCount,
        estimatedCost: job.estimatedCost ? Number(job.estimatedCost) : null,
        printerId: job.printerId,
        files: filesWithUrls,
        printer: job.printer ? {
          id: job.printer.id,
          name: job.printer.name,
          status: job.printer.status,
          macAddress: job.printer.macAddress,
          ipAddress: job.printer.ipAddress
        } : null,
        // Legacy compatibility for single-file connectors
        documentUrl: filesWithUrls[0].url,
      });
      console.log("[TRACE_CONNECTOR_POLL] CONNECTOR_JOB_ELIGIBLE", { 
        jobId: job.id, 
        printerId: job.printerId,
        organizationId
      });
    } else {
      logger.warn("JOB_DISCOVERY_EXCLUDED", { 
        jobId: job.id,
        reason: allFilesValid ? "no_files" : "validation_error",
        organizationId
      });
    }
  }

  return eligibleJobs;
}

export async function updatePrintJobStatusFromConnector(
  organizationId: string,
  connectorId: string,
  jobId: string,
  status: "CLAIMED" | "PROCESSING" | "PRINT_SUBMITTED" | "PRINTING" | "COMPLETED" | "FAILED",
  params?: {
    notes?: string;
    printAttemptId?: string;
    spoolerJobId?: string;
    errorStage?: string;
    errorCode?: string;
  }
) {
  const { notes, printAttemptId, spoolerJobId, errorStage, errorCode } = params || {};
  
  const job = await prisma.printJob.findFirst({
    where: { id: jobId, organizationId },
    include: { printer: true },
  });

  if (!job) throw new Error("Job not found");

  let isAuthorized = false;
  if (job.claimedByConnectorId === connectorId) {
    isAuthorized = true;
  } else if (job.printerId && job.printer) {
    if (job.printer.connectorId === connectorId) {
      isAuthorized = true;
    } else {
      const existingPrinterConnector = job.printer.connectorId
        ? await prisma.connector.findUnique({ where: { id: job.printer.connectorId } })
        : null;
      const currentConnector = await prisma.connector.findUnique({ where: { id: connectorId } });

      if (
        existingPrinterConnector &&
        currentConnector &&
        existingPrinterConnector.apiKeyId &&
        existingPrinterConnector.apiKeyId === currentConnector.apiKeyId
      ) {
        isAuthorized = true;
      }
    }
  } else if (!job.printerId) {
    isAuthorized = true;
  }

  if (!isAuthorized) {
    throw new Error("CONNECTOR_NOT_ASSIGNED_TO_PRINTER");
  }

  // Verify ownership if already claimed
  if (job.claimedByConnectorId && job.claimedByConnectorId !== connectorId) {
    // Check if lease expired
    if (job.claimExpiresAt && job.claimExpiresAt > new Date()) {
      throw new Error("Job claimed by another connector");
    }
  }

  // Prevent moving backwards (simple version)
  const statusOrder: Record<string, number> = {
    "RELEASED": 0,
    "WAITING_FOR_PRINTER": 0,
    "CLAIMED": 1,
    "PROCESSING": 2,
    "PRINT_SUBMITTED": 3,
    "PRINTING": 4,
    "COMPLETED": 5,
    "FAILED": 5,
    "CANCELLED": 5,
    "STUCK": 5
  };

  if (statusOrder[job.status] > statusOrder[status]) {
    logger.warn("STATUS_BACKWARDS_REJECTED", { jobId, from: job.status, to: status, connectorId });
    return job; // Silently ignore or return current
  }

  const updatedJob = await prisma.printJob.update({
    where: { id: jobId, organizationId },
    data: {
      status,
      completedAt: ["COMPLETED", "FAILED", "CANCELLED"].includes(status) ? completedAtForStatus(status) : undefined,
      claimedByConnectorId: connectorId,
      claimedAt: status === "CLAIMED" ? new Date() : job.claimedAt,
      claimExpiresAt: ["COMPLETED", "FAILED", "CANCELLED"].includes(status) 
        ? null 
        : new Date(Date.now() + 15 * 60 * 1000), // Refresh lease
      currentPrintAttemptId: printAttemptId || job.currentPrintAttemptId,
      lastSpoolerJobId: spoolerJobId || job.lastSpoolerJobId,
      events: {
        create: {
          fromStatus: job.status,
          toStatus: status,
          note: notes || `Print job reported ${status.toLowerCase()} by connector ${connectorId}.`,
          metadata: Object.fromEntries(
            Object.entries({
              printAttemptId,
              spoolerJobId,
              errorStage,
              errorCode,
            }).filter(([_, v]) => v !== undefined)
          )
        },
      },
    },
  });

  logger.info(`JOB_EVENT_${status}`, {
    jobId,
    connectorId,
    status,
    printAttemptId,
    spoolerJobId,
    errorStage,
    errorCode,
  });

  // If printer was associated, free it back to ONLINE if no other printing jobs
  if (["COMPLETED", "FAILED", "CANCELLED"].includes(status) && job.printerId) {
    const activeJobsOnPrinter = await prisma.printJob.count({
      where: { 
        printerId: job.printerId, 
        status: { in: ["CLAIMED", "PROCESSING", "PRINT_SUBMITTED", "PRINTING"] } 
      },
    });
    if (activeJobsOnPrinter === 0) {
      await prisma.printer.update({
        where: { id: job.printerId },
        data: { status: "ONLINE" },
      });
    }
  } else if (["CLAIMED", "PROCESSING", "PRINT_SUBMITTED", "PRINTING"].includes(status) && job.printerId) {
    // Ensure printer is BUSY
    await prisma.printer.update({
      where: { id: job.printerId },
      data: { status: "BUSY" },
    });
  }

  return updatedJob;
}

export async function claimPrintJob(
  organizationId: string,
  connectorId: string,
  jobId: string,
  claimedPrinterId?: string
) {
  logger.info("JOB_CLAIM_ATTEMPTED", { jobId, connectorId, organizationId, claimedPrinterId });

  return await prisma.$transaction(async (tx) => {
    const job = await tx.printJob.findFirst({
      where: { id: jobId, organizationId },
      include: { printer: true },
    });

    if (!job) {
      logger.error("JOB_CLAIM_REJECTED", { jobId, connectorId, organizationId, reason: "JOB_NOT_FOUND" });
      throw new Error("Job not found");
    }

    let assignedPrinterId: string | null = job.printerId || null;

    // 1. If employee already selected a printer for this job (job.printerId is set)
    if (job.printerId && job.printer) {
      if (job.printer.organizationId !== organizationId) {
        throw new Error("PRINTER_NOT_IN_ORGANIZATION");
      }

      // If printer belongs to organization but connectorId is null, link it to this claiming connector
      if (!job.printer.connectorId) {
        await tx.printer.update({
          where: { id: job.printer.id },
          data: { connectorId, status: "ONLINE", lastSeenAt: new Date() },
        });
        job.printer.connectorId = connectorId;
      } else if (job.printer.connectorId !== connectorId) {
        const existingPrinterConnector = await tx.connector.findUnique({
          where: { id: job.printer.connectorId },
        });
        const claimingConnector = await tx.connector.findUnique({
          where: { id: connectorId },
        });

        const isSameTerminal =
          existingPrinterConnector &&
          claimingConnector &&
          existingPrinterConnector.apiKeyId &&
          existingPrinterConnector.apiKeyId === claimingConnector.apiKeyId;

        if (isSameTerminal) {
          await tx.printer.update({
            where: { id: job.printer.id },
            data: { connectorId, status: "ONLINE", lastSeenAt: new Date() },
          });
          job.printer.connectorId = connectorId;
        } else {
          throw new Error("CONNECTOR_NOT_ASSIGNED_TO_PRINTER");
        }
      }
      assignedPrinterId = job.printer.id;
    } else if (claimedPrinterId) {
      // 2. Connector explicitly requested to print to a specific printer
      const requestedPrinter = await tx.printer.findFirst({
        where: {
          id: claimedPrinterId,
          organizationId,
          deletedAt: null,
          OR: [{ connectorId }, { connectorId: null }],
        },
      });
      if (requestedPrinter) {
        if (!requestedPrinter.connectorId) {
          await tx.printer.update({
            where: { id: requestedPrinter.id },
            data: { connectorId, status: "ONLINE", lastSeenAt: new Date() },
          });
        }
        assignedPrinterId = requestedPrinter.id;
      }
    }

    // 3. If job still has no printer assigned, perform auto-assignment or preserve unassigned for cloud delivery
    if (!assignedPrinterId) {
      const candidatePrinter = await tx.printer.findFirst({
        where: {
          organizationId,
          deletedAt: null,
          OR: [
            { connectorId },
            { connectorId: null }
          ]
        },
        orderBy: [
          { status: "asc" }, // Prefer ONLINE if one exists
          { isDefault: "desc" },
          { lastSeenAt: "desc" }
        ],
      });
      // Allow connector to claim and download even if physical printer is offline
      assignedPrinterId = candidatePrinter?.id || null;
    }

    const isClaimable = ["RELEASED", "WAITING_FOR_PRINTER"].includes(job.status) || 
                       (job.claimExpiresAt && job.claimExpiresAt < new Date());
    
    if (!isClaimable && job.claimedByConnectorId !== connectorId) {
      logger.error("JOB_CLAIM_REJECTED", { 
        jobId, 
        connectorId, 
        organizationId, 
        reason: "JOB_ALREADY_CLAIMED",
        currentClaimant: job.claimedByConnectorId,
        expiresAt: job.claimExpiresAt
      });
      throw new Error("JOB_ALREADY_CLAIMED");
    }

    const now = new Date();
    const expiresAt = new Date(now.getTime() + 10 * 60 * 1000);
    const token = randomBytes(16).toString("hex");

    const updatedJob = await tx.printJob.update({
      where: { id: jobId },
      data: {
        status: "CLAIMED",
        printerId: assignedPrinterId,
        claimedByConnectorId: connectorId,
        claimedAt: now,
        claimExpiresAt: expiresAt,
        claimToken: token,
        events: {
          create: {
            fromStatus: job.status,
            toStatus: "CLAIMED",
            note: `Job atomically claimed by connector ${connectorId} on printer ${assignedPrinterId}.`,
          }
        }
      },
      include: { files: true, printer: true }
    });

    logger.info("JOB_CLAIMED_SUCCESS", {
      jobId,
      connectorId,
      organizationId,
      printerId: assignedPrinterId,
      status: "CLAIMED"
    });

    logger.info("JOB_CLAIMED", { 
      jobId: updatedJob.id, 
      connectorId, 
      organizationId,
      expiresAt 
    });

    return updatedJob;
  });
}

export async function recordJobEvent(
  organizationId: string,
  connectorId: string,
  jobId: string,
  event: string,
  metadata?: Record<string, any>,
  note?: string
) {
  const job = await prisma.printJob.findFirst({
    where: { id: jobId, organizationId },
  });

  if (!job) throw new Error("Job not found");

  const createdEvent = await prisma.printJobEvent.create({
    data: {
      printJobId: jobId,
      toStatus: job.status, // Event doesn't change status
      note: note || `Connector event: ${event}`,
      metadata: Object.fromEntries(
        Object.entries({
          ...metadata,
          connectorId,
          eventType: event,
        }).filter(([_, v]) => v !== undefined)
      ),
    },
  });

  logger.info(`JOB_TRACE_${event}`, {
    jobId,
    connectorId,
    event,
    ...metadata,
  });

  return createdEvent;
}

export async function detectStuckJobs(organizationId: string) {
  const now = new Date();
  const stuckThreshold = new Date(now.getTime() - 30 * 60 * 1000); // 30 mins

  const stuckJobs = await prisma.printJob.findMany({
    where: {
      organizationId,
      status: { in: ["CLAIMED", "PROCESSING", "PRINT_SUBMITTED", "PRINTING"] },
      OR: [
        { claimExpiresAt: { lt: now } },
        { updatedAt: { lt: stuckThreshold } }
      ]
    }
  });

  if (stuckJobs.length === 0) return [];

  const results = await Promise.all(stuckJobs.map(async (job) => {
    // If it's just an expired claim, we might want to move it to STUCK for manual intervention
    // instead of automatically re-releasing it, as per instructions.
    return prisma.printJob.update({
      where: { id: job.id },
      data: {
        status: "STUCK",
        events: {
          create: {
            fromStatus: job.status,
            toStatus: "STUCK",
            note: `Job detected as stuck. Claim expired or no updates for 30 mins. Manual intervention required.`,
          }
        }
      }
    });
  }));

  return results;
}
