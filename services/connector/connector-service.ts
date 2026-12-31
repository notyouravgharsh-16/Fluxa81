import { prisma as defaultPrisma } from "@/database/client";
import { logger as defaultLogger } from "@/services/audit/logger";
import { completedAtForStatus } from "@/services/print-jobs/status-utils";
import {
  ACTIVE_INFLIGHT_JOB_STATUSES,
  PRE_SUBMISSION_CLAIM_STATUSES,
  POST_SUBMISSION_INFLIGHT_STATUSES,
  canRecoverPrintJob,
  evaluateClaimDecision,
  normalizeCompletionConfidence,
  normalizeErrorStage,
  resolveEffectiveHeartbeatPrinterStatus,
  validateConnectorStatusTransition,
  type CompletionConfidence,
  type ConnectorMutableStatus,
  type RecoveryTargetStatus,
} from "@/services/print-jobs/status-machine";
import { z } from "zod";
import {
  upsertPrinterFromDiscovery as defaultUpsertPrinterFromDiscovery,
  updatePrinterTelemetry as defaultUpdatePrinterTelemetry,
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
import {
  createSignedFileUrl as defaultCreateSignedFileUrl,
} from "@/services/storage/supabase-storage";

const CLAIM_LEASE_MS = 10 * 60 * 1000;
const STATUS_LEASE_REFRESH_MS = 15 * 60 * 1000;

export interface ConnectorServiceDeps {
  prisma: any;
  logger: typeof defaultLogger;
  upsertPrinterFromDiscovery: typeof defaultUpsertPrinterFromDiscovery;
  updatePrinterTelemetry: typeof defaultUpdatePrinterTelemetry;
  createSignedFileUrl: typeof defaultCreateSignedFileUrl;
  now: () => Date;
}

const defaultDeps: ConnectorServiceDeps = {
  prisma: defaultPrisma,
  logger: defaultLogger,
  upsertPrinterFromDiscovery: defaultUpsertPrinterFromDiscovery,
  updatePrinterTelemetry: defaultUpdatePrinterTelemetry,
  createSignedFileUrl: defaultCreateSignedFileUrl,
  now: () => new Date(),
};

const registerPrinterSchema = z.object({
  name: z.string(),
  macAddress: z.string(),
  ipAddress: z.string().optional(),
  brand: z.string().optional(),
  model: z.string().optional(),
  connectorId: z.string().optional(),
});

const compositeHeartbeatSchema = z.object({
  connectorId: z.string().min(1),
  hostname: z.string().optional(),
  ipAddress: z.string().optional(),
  version: z.string().optional(),
  status: z.enum(["ONLINE", "OFFLINE", "STARTING", "ERROR", "DEGRADED"]),
  printers: z.array(
    z.object({
      name: z.string().optional(),
      macAddress: z.string().optional(),
      connectionType: z
        .enum(["USB", "WIFI", "ETHERNET", "BLUETOOTH", "IPP", "NETWORK_IP", "CLOUD"])
        .optional(),
      brand: z.string().optional(),
      model: z.string().optional(),
      ipAddress: z.string().optional(),
      discoveryId: z.string().optional(),
      status: z.enum(["ONLINE", "OFFLINE", "BUSY", "ERROR", "MAINTENANCE", "PAUSED"]),
      health: z.enum(["GOOD", "WARNING", "CRITICAL", "UNKNOWN"]).optional(),
      inkLevel: z.any().optional(),
      capabilities: z
        .object({
          protocol: z.string().optional(),
          port: z.number().int().optional(),
          resourcePath: z.string().optional(),
          secure: z.boolean().optional(),
          documentFormats: z.array(z.string()).optional(),
          bluetoothClassMajor: z.number().int().optional(),
          bluetoothHasRenderService: z.boolean().optional(),
          serviceUuids: z.array(z.string()).optional(),
        })
        .optional(),
    })
  ),
});

const heartbeatSchema = z.object({
  macAddress: z.string(),
  status: z.enum(["ONLINE", "OFFLINE", "BUSY", "ERROR", "MAINTENANCE"]),
  health: z.enum(["GOOD", "WARNING", "CRITICAL", "UNKNOWN"]).optional(),
  inkLevel: z.any().optional(),
});

function inferProtocolFromPrinter(printer?: {
  driver?: string | null;
  connectionType?: string | null;
} | null): string | null {
  if (!printer) return null;
  return printer.driver || printer.connectionType || null;
}

export function createConnectorService(overrides: Partial<ConnectorServiceDeps> = {}) {
  const deps: ConnectorServiceDeps = { ...defaultDeps, ...overrides };

  async function buildConnectorJobPayload(job: any, options?: { baseUrl?: string }) {
    const orderedFiles = [...(job.files || [])].sort((a: any, b: any) => {
      const aTime = a.createdAt ? new Date(a.createdAt).getTime() : 0;
      const bTime = b.createdAt ? new Date(b.createdAt).getTime() : 0;
      if (aTime !== bTime) return aTime - bTime;
      return String(a.id).localeCompare(String(b.id));
    });

    if (orderedFiles.length === 0) {
      return { eligible: false as const, reason: "no_files" as const };
    }

    const filesWithUrls: any[] = [];
    for (const file of orderedFiles) {
      if (!file.storageKey || !file.checksumSha256 || !file.storageVerifiedAt) {
        deps.logger.error("CONNECTOR_FILE_MISSING", {
          jobId: job.id,
          printerId: job.printerId ?? null,
          reason: "missing_storage_key",
          organizationId: job.organizationId,
        });
        return { eligible: false as const, reason: "missing_storage_key" as const };
      }

      const url = await deps.createSignedFileUrl(file.storageKey, 3600, {
        fileId: file.id,
        jobId: job.id,
        baseUrl: options?.baseUrl,
      });

      filesWithUrls.push({
        id: file.id,
        fileName: file.fileName,
        fileSize: file.fileSize,
        mimeType: file.mimeType,
        checksumSha256: file.checksumSha256,
        storageKey: file.storageKey,
        url,
      });
    }

    return {
      eligible: true as const,
      payload: {
        id: job.id,
        title: job.title,
        status: job.status,
        copies: job.copies,
        color: job.color,
        duplex: job.duplex,
        pageCount: job.pageCount,
        estimatedCost: job.estimatedCost ? Number(job.estimatedCost) : null,
        printerId: job.printerId,
        claimedByConnectorId: job.claimedByConnectorId ?? null,
        claimExpiresAt: job.claimExpiresAt ?? null,
        currentPrintAttemptId: job.currentPrintAttemptId ?? null,
        lastSpoolerJobId: job.lastSpoolerJobId ?? null,
        fileCount: filesWithUrls.length,
        files: filesWithUrls,
        printer: job.printer
          ? {
              id: job.printer.id,
              name: job.printer.name,
              status: job.printer.status,
              macAddress: job.printer.macAddress,
              ipAddress: job.printer.ipAddress,
              connectorId: job.printer.connectorId ?? null,
              driver: job.printer.driver ?? null,
              connectionType: job.printer.connectionType ?? null,
            }
          : null,
        // Single-file compatibility field; connectors must prefer `files[]` for multi-file jobs.
        documentUrl: filesWithUrls[0].url,
      },
    };
  }

  /**
   * Resolves an independent connector terminal strictly by (organizationId, connectorId).
   * Shared organization API keys never collapse distinct terminals into a single record.
   */
  async function resolveConnectorTerminal(
    organizationId: string,
    apiKeyId: string,
    connectorId: string,
    metadata?: { hostname?: string; ipAddress?: string; version?: string; status?: string }
  ) {
    const existing = await deps.prisma.connector.findUnique({
      where: { id: connectorId },
    });

    if (existing && existing.organizationId !== organizationId) {
      throw new Error("CONNECTOR_ORGANIZATION_MISMATCH");
    }

    const now = deps.now();
    if (existing) {
      if (existing.apiKeyId && existing.apiKeyId !== apiKeyId) {
        const previousKey = await deps.prisma.organizationApiKey.findUnique({
          where: { id: existing.apiKeyId },
        });
        const previousKeyActive =
          Boolean(previousKey) && (!previousKey.expiresAt || previousKey.expiresAt >= now);
        if (previousKeyActive) {
          throw new Error("CONNECTOR_IDENTITY_CONFLICT");
        }
      }

      return deps.prisma.connector.update({
        where: { id: connectorId },
        data: {
          status: metadata?.status ?? existing.status,
          lastSeenAt: now,
          ...(metadata?.hostname !== undefined ? { hostname: metadata.hostname } : {}),
          ...(metadata?.ipAddress !== undefined ? { ipAddress: metadata.ipAddress } : {}),
          ...(metadata?.version !== undefined ? { version: metadata.version } : {}),
          apiKeyId,
        },
      });
    }

    return deps.prisma.connector.create({
      data: {
        id: connectorId,
        organizationId,
        name: metadata?.hostname || `Connector-${connectorId.slice(0, 8)}`,
        status: metadata?.status ?? "ONLINE",
        hostname: metadata?.hostname,
        ipAddress: metadata?.ipAddress,
        version: metadata?.version,
        lastSeenAt: now,
        apiKeyId,
      },
    });
  }

  async function verifyOrganizationApiKey(key: string) {
    const apiKey = await deps.prisma.organizationApiKey.findUnique({
      where: { key },
      include: { organization: true },
    });

    if (
      !apiKey ||
      !apiKey.organization ||
      apiKey.organization.status !== "ACTIVE" ||
      apiKey.organization.deletedAt !== null ||
      (apiKey.expiresAt && apiKey.expiresAt < deps.now())
    ) {
      return null;
    }

    void deps.prisma.organizationApiKey
      .update({
        where: { id: apiKey.id },
        data: { lastUsedAt: deps.now() },
      })
      .catch((error: any) =>
        deps.logger.warn("CONNECTOR_API_KEY_TOUCH_FAILED", { error: error.message })
      );

    return { organization: apiKey.organization, apiKeyId: apiKey.id };
  }

  async function createOrganizationApiKey(organizationId: string, name: string) {
    const key = `fluxa_${randomBytes(32).toString("hex")}`;

    return deps.prisma.organizationApiKey.create({
      data: {
        organizationId,
        name,
        key,
      },
    });
  }

  async function registerPrinter(organizationId: string, data: any) {
    const validated = registerPrinterSchema.parse(data);
    if (isNonPrinterHardware(validated)) {
      throw new Error(
        `Device "${validated.name}" is a non-printer peripheral and cannot be registered as a printer.`
      );
    }
    return deps.upsertPrinterFromDiscovery(organizationId, validated);
  }

  async function syncPrinterBusyStatus(
    db: any,
    organizationId: string,
    printerId: string | null | undefined,
    excludeJobId?: string
  ) {
    if (!printerId) return;

    const activeJobsOnPrinter = await db.printJob.count({
      where: {
        organizationId,
        printerId,
        ...(excludeJobId ? { id: { not: excludeJobId } } : {}),
        status: { in: [...ACTIVE_INFLIGHT_JOB_STATUSES] },
      },
    });

    await db.printer.update({
      where: { id: printerId },
      data: { status: activeJobsOnPrinter > 0 ? "BUSY" : "ONLINE" },
    });
  }

  async function processCompositeHeartbeat(
    organizationId: string,
    apiKeyId: string,
    data: any
  ) {
    const validated = compositeHeartbeatSchema.parse(data);
    const now = deps.now();

    const connector = await resolveConnectorTerminal(
      organizationId,
      apiKeyId,
      validated.connectorId,
      {
        hostname: validated.hostname,
        ipAddress: validated.ipAddress,
        version: validated.version,
        status: validated.status,
      }
    );

    const validPrinters: HeartbeatPrinterPayload[] = validated.printers
      .filter((printer) => isSupportedPrinterHeartbeat(printer))
      .filter((printer) => deriveStablePrinterIdentity(printer) !== null);

    if (validated.printers.length > validPrinters.length) {
      deps.logger.warn("HEARTBEAT_PRINTER_REJECTED", {
        connectorId: connector.id,
        organizationId,
        rejectedCount: validated.printers.length - validPrinters.length,
      });
    }

    // Only manage printers bound to THIS connector terminal; never disturb other terminals.
    if (validated.status === "OFFLINE" || validPrinters.length === 0) {
      await deps.prisma.printer.updateMany({
        where: {
          organizationId,
          connectorId: connector.id,
          status: { in: ["ONLINE", "BUSY", "PAUSED"] },
        },
        data: { status: "OFFLINE" },
      });
    } else {
      const activeIds = validPrinters
        .map((p) => deriveStablePrinterIdentity(p))
        .filter((id): id is string => Boolean(id));

      await deps.prisma.printer.updateMany({
        where: {
          organizationId,
          connectorId: connector.id,
          status: { in: ["ONLINE", "BUSY", "PAUSED"] },
          ...(activeIds.length ? { macAddress: { notIn: activeIds } } : {}),
        },
        data: { status: "OFFLINE" },
      });
    }

    for (const p of validPrinters) {
      const stableIdentity = deriveStablePrinterIdentity(p);
      if (!stableIdentity) continue;

      try {
        const printer = await deps.upsertPrinterFromDiscovery(organizationId, {
          name: p.name || stableIdentity,
          macAddress: stableIdentity,
          connectionType: mapHeartbeatConnectionType(
            p.connectionType,
            p.capabilities?.protocol
          ),
          brand: p.brand,
          model: p.model,
          ipAddress: p.ipAddress,
          driver: p.capabilities?.protocol,
          supportedFileTypes: extractSupportedFileTypes(p),
          connectorId: connector.id,
          reportedStatus: p.status,
        });

        const activeJobCount = await deps.prisma.printJob.count({
          where: {
            organizationId,
            printerId: printer.id,
            status: { in: [...ACTIVE_INFLIGHT_JOB_STATUSES] },
          },
        });

        const nextStatus = resolveEffectiveHeartbeatPrinterStatus({
          reportedStatus: p.status,
          activeJobCount,
        });

        if (activeJobCount > 0 && p.status === "ONLINE") {
          deps.logger.info("HEARTBEAT_BUSY_PRESERVED", {
            jobId: null,
            connectorId: connector.id,
            printerId: printer.id,
            protocol: p.capabilities?.protocol || null,
            transition: `BUSY -> BUSY (suppressed ONLINE overwrite while ${activeJobCount} job(s) active)`,
          });
        }

        await deps.prisma.printer.update({
          where: { id: printer.id },
          data: {
            status: nextStatus as any,
            health: p.health as any,
            lastSeenAt: now,
            connectorId: connector.id,
            inkLevel: p.inkLevel as any,
            ...(p.ipAddress ? { ipAddress: p.ipAddress } : {}),
          },
        });
      } catch (e: any) {
        deps.logger.error("HEARTBEAT_PRINTER_UPDATE_FAILED", {
          connectorId: connector.id,
          printerIdentity: stableIdentity,
          error: e?.message || String(e),
        });
      }
    }

    return connector;
  }

  async function printerHeartbeat(organizationId: string, data: any) {
    const validated = heartbeatSchema.parse(data);

    const printer = await deps.prisma.printer.findUnique({
      where: {
        organizationId_macAddress: {
          organizationId,
          macAddress: validated.macAddress,
        },
      },
    });

    if (!printer) throw new Error("Printer not registered");

    const activeJobCount = await deps.prisma.printJob.count({
      where: {
        organizationId,
        printerId: printer.id,
        status: { in: [...ACTIVE_INFLIGHT_JOB_STATUSES] },
      },
    });

    const effectiveStatus = resolveEffectiveHeartbeatPrinterStatus({
      reportedStatus: validated.status,
      activeJobCount,
    });

    return deps.prisma.printer.update({
      where: { id: printer.id },
      data: {
        status: effectiveStatus as any,
        ...(validated.health ? { health: validated.health as any } : {}),
        ...(validated.inkLevel !== undefined ? { inkLevel: validated.inkLevel as any } : {}),
        lastSeenAt: deps.now(),
      },
    });
  }

  async function getPendingJobsForPrinter(
    organizationId: string,
    macAddress: string,
    options?: { baseUrl?: string }
  ) {
    const printer = await deps.prisma.printer.findUnique({
      where: {
        organizationId_macAddress: {
          organizationId,
          macAddress,
        },
      },
    });

    if (!printer) return [];

    const jobs = await deps.prisma.printJob.findMany({
      where: {
        organizationId,
        printerId: printer.id,
        status: { in: ["RELEASED", "WAITING_FOR_PRINTER"] },
      },
      include: { files: true, printer: true },
      orderBy: { createdAt: "asc" },
    });

    const results: any[] = [];
    for (const job of jobs) {
      const built = await buildConnectorJobPayload(job, options);
      if (built.eligible) results.push(built.payload);
    }
    return results;
  }

  async function getPendingJobsForOrganization(
    organizationId: string,
    connectorId?: string,
    options?: { baseUrl?: string }
  ) {
    const now = deps.now();

    const jobs = await deps.prisma.printJob.findMany({
      where: {
        organizationId,
        OR: [
          // Released / waiting jobs ready for claim on unassigned printers or this terminal's printers
          {
            status: { in: ["RELEASED", "WAITING_FOR_PRINTER"] as const },
            OR: [
              { printerId: null },
              {
                printer: {
                  organizationId,
                  OR: [
                    ...(connectorId ? [{ connectorId }] : []),
                    { connectorId: null },
                  ],
                },
              },
            ],
          },
          // In-flight jobs owned by this connector (for reconnect/sync continuity)
          ...(connectorId
            ? [
                {
                  status: { in: [...ACTIVE_INFLIGHT_JOB_STATUSES] },
                  claimedByConnectorId: connectorId,
                },
              ]
            : []),
          // Recoverable pre-submission leases that expired without advancing past PROCESSING
          {
            status: { in: [...PRE_SUBMISSION_CLAIM_STATUSES] },
            claimExpiresAt: { lt: now },
            OR: [
              { printerId: null },
              {
                printer: {
                  organizationId,
                  OR: [
                    ...(connectorId ? [{ connectorId }] : []),
                    { connectorId: null },
                  ],
                },
              },
            ],
          },
        ],
      },
      include: {
        files: true,
        printer: true,
      },
      orderBy: { createdAt: "asc" },
    });

    const eligibleJobs: any[] = [];
    for (const job of jobs) {
      const built = await buildConnectorJobPayload(job, options);
      if (built.eligible) {
        deps.logger.info("JOB_DISCOVERED", {
          jobId: job.id,
          connectorId: connectorId ?? null,
          printerId: job.printerId ?? null,
          protocol: inferProtocolFromPrinter(job.printer),
          transition: `${job.status} -> POLL_RETURNED`,
          fileCount: built.payload.fileCount,
        });
        eligibleJobs.push(built.payload);
      } else {
        deps.logger.warn("JOB_DISCOVERY_EXCLUDED", {
          jobId: job.id,
          connectorId: connectorId ?? null,
          printerId: job.printerId ?? null,
          reason: built.reason,
          organizationId,
        });
      }
    }

    return eligibleJobs;
  }

  async function updatePrintJobStatusFromConnector(
    organizationId: string,
    connectorId: string,
    jobId: string,
    status: ConnectorMutableStatus,
    params?: {
      notes?: string;
      printAttemptId?: string;
      spoolerJobId?: string;
      errorStage?: string;
      errorCode?: string;
      completionConfidence?: CompletionConfidence | string;
      idempotencyKey?: string;
    }
  ) {
    const { notes, printAttemptId, spoolerJobId, errorStage, errorCode, completionConfidence, idempotencyKey } = params || {};
    const canonicalErrorStage = normalizeErrorStage(errorStage);
    const canonicalConfidence = normalizeCompletionConfidence(completionConfidence);
    const now = deps.now();

    return deps.prisma.$transaction(async (tx: any) => {
      const job = await tx.printJob.findFirst({
        where: { id: jobId, organizationId },
        include: { printer: true, files: true },
      });

      if (!job) throw new Error("Job not found");

      // Strict per-terminal ownership verification (shared org API key never authorizes another terminal).
      if (job.claimedByConnectorId && job.claimedByConnectorId !== connectorId) {
        deps.logger.warn("JOB_STATUS_REJECTED_LEASE_OWNER", {
          jobId,
          connectorId,
          ownerConnectorId: job.claimedByConnectorId,
          printerId: job.printerId ?? null,
          protocol: inferProtocolFromPrinter(job.printer),
          transition: `${job.status} -> ${status}`,
        });
        throw new Error("JOB_CLAIMED_BY_ANOTHER_CONNECTOR");
      }

      if (
        !job.claimedByConnectorId &&
        job.printerId &&
        job.printer?.connectorId &&
        job.printer.connectorId !== connectorId
      ) {
        throw new Error("CONNECTOR_NOT_ASSIGNED_TO_PRINTER");
      }

      const validation = validateConnectorStatusTransition(job.status, status);
      if (!validation.valid) {
        deps.logger.warn("INVALID_STATUS_TRANSITION_REJECTED", {
          jobId,
          connectorId,
          printerId: job.printerId ?? null,
          protocol: inferProtocolFromPrinter(job.printer),
          transition: `${job.status} -> ${status}`,
          code: validation.code,
          reason: validation.reason,
        });
        throw new Error(`${validation.code}: ${validation.reason}`);
      }

      if (
        (job.status === "PRINT_SUBMITTED" || job.status === "PRINTING") &&
        printAttemptId &&
        job.currentPrintAttemptId &&
        printAttemptId !== job.currentPrintAttemptId
      ) {
        deps.logger.warn("CONCURRENT_PRINT_ATTEMPT_CONFLICT", {
          jobId,
          connectorId,
          activeAttemptId: job.currentPrintAttemptId,
          incomingAttemptId: printAttemptId,
        });
        throw new Error("CONCURRENT_PRINT_ATTEMPT_CONFLICT");
      }

      const isTerminal = ["COMPLETED", "FAILED", "CANCELLED"].includes(status);

      if (validation.idempotent) {
        const refreshed = isTerminal
          ? job
          : await tx.printJob.update({
              where: { id: jobId },
              data: {
                claimExpiresAt: new Date(now.getTime() + STATUS_LEASE_REFRESH_MS),
              },
              include: { files: true, printer: true },
            });

        deps.logger.info("JOB_STATUS_IDEMPOTENT", {
          jobId,
          connectorId,
          printerId: job.printerId ?? null,
          protocol: inferProtocolFromPrinter(job.printer),
          transition: `${job.status} -> ${status}`,
        });
        return refreshed;
      }

      const compareResult = await tx.printJob.updateMany({
        where: {
          id: jobId,
          organizationId,
          status: job.status,
          OR: [{ claimedByConnectorId: connectorId }, { claimedByConnectorId: null }],
        },
        data: {
          status,
          completedAt: isTerminal
            ? completedAtForStatus(status, job.completedAt, now)
            : undefined,
          claimedByConnectorId: connectorId,
          claimedAt: status === "CLAIMED" ? now : job.claimedAt ?? now,
          claimExpiresAt: isTerminal
            ? null
            : new Date(now.getTime() + STATUS_LEASE_REFRESH_MS),
          currentPrintAttemptId: printAttemptId || job.currentPrintAttemptId,
          lastSpoolerJobId: spoolerJobId || job.lastSpoolerJobId,
        },
      });

      if (compareResult.count === 0) {
        throw new Error("CONCURRENT_STATUS_CONFLICT");
      }

      await tx.printJobEvent.create({
        data: {
          printJobId: jobId,
          fromStatus: job.status,
          toStatus: status,
          note:
            notes ||
            `Print job reported ${status.toLowerCase()} by connector ${connectorId}.`,
          metadata: Object.fromEntries(
            Object.entries({
              connectorId,
              printerId: job.printerId ?? undefined,
              protocol: inferProtocolFromPrinter(job.printer) ?? undefined,
              transition: `${job.status} -> ${status}`,
              printAttemptId,
              spoolerJobId,
              errorStage: canonicalErrorStage ?? errorStage,
              errorCode,
              completionConfidence: canonicalConfidence,
              idempotencyKey,
            }).filter(([_, v]) => v !== undefined)
          ),
        },
      });

      await syncPrinterBusyStatus(tx, organizationId, job.printerId);

      const updatedJob = await tx.printJob.findFirst({
        where: { id: jobId, organizationId },
        include: { files: true, printer: true },
      });

      deps.logger.info(`JOB_EVENT_${status}`, {
        jobId,
        connectorId,
        printerId: job.printerId ?? null,
        protocol: inferProtocolFromPrinter(job.printer),
        transition: `${job.status} -> ${status}`,
        printAttemptId,
        spoolerJobId,
        errorStage: canonicalErrorStage ?? errorStage,
        errorCode,
        completionConfidence: canonicalConfidence,
      });

      return updatedJob;
    }, { maxWait: 10_000, timeout: 20_000 });
  }

  async function claimPrintJob(
    organizationId: string,
    connectorId: string,
    jobId: string,
    claimedPrinterId?: string,
    options?: { baseUrl?: string }
  ) {
    const now = deps.now();

    const claimedRow = await deps.prisma.$transaction(async (tx: any) => {
      const job = await tx.printJob.findFirst({
        where: { id: jobId, organizationId },
        include: { printer: true, files: true },
      });

      if (!job) {
        deps.logger.error("JOB_CLAIM_REJECTED", {
          jobId,
          connectorId,
          organizationId,
          reason: "JOB_NOT_FOUND",
        });
        throw new Error("Job not found");
      }

      if (!job.files?.length || job.files.some((f: any) => !f.storageKey || !f.checksumSha256 || !f.storageVerifiedAt)) {
        throw new Error("BINARY_MISSING: Cannot claim job without verified binary files.");
      }

      const decision = evaluateClaimDecision(job, connectorId, now);

      if (decision.action === "REJECT_ALREADY_CLAIMED") {
        deps.logger.warn("JOB_CLAIM_REJECTED", {
          jobId,
          connectorId,
          printerId: job.printerId ?? null,
          protocol: inferProtocolFromPrinter(job.printer),
          transition: `${job.status} -> REJECTED_409`,
          reason: "JOB_ALREADY_CLAIMED",
          currentClaimant: job.claimedByConnectorId,
        });
        throw new Error("JOB_ALREADY_CLAIMED");
      }

      if (decision.action === "REJECT_TERMINAL") {
        throw new Error(`JOB_TERMINAL_STATE: Job is already ${job.status}`);
      }

      if (decision.action === "REJECT_REQUIRES_RECOVERY") {
        throw new Error(`JOB_REQUIRES_MANUAL_RECOVERY: Job in ${job.status} requires explicit recovery.`);
      }

      if (decision.action === "REJECT_NOT_RELEASED") {
        throw new Error(`JOB_NOT_RELEASED: Job status ${job.status} is not eligible for claim.`);
      }

      // Resolve and validate printer ownership strictly per terminal.
      let assignedPrinterId: string | null = job.printerId || null;
      let resolvedPrinterObj = job.printer ?? null;

      if (job.printerId && job.printer) {
        if (job.printer.organizationId !== organizationId) {
          throw new Error("PRINTER_NOT_IN_ORGANIZATION");
        }
        if (job.printer.connectorId && job.printer.connectorId !== connectorId) {
          throw new Error("CONNECTOR_NOT_ASSIGNED_TO_PRINTER");
        }
        if (!job.printer.connectorId) {
          await tx.printer.update({
            where: { id: job.printer.id },
            data: { connectorId, lastSeenAt: now },
          });
        }
      }

      if (!assignedPrinterId && claimedPrinterId) {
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
              data: { connectorId, lastSeenAt: now },
            });
          }
          assignedPrinterId = requestedPrinter.id;
          resolvedPrinterObj = requestedPrinter;
        }
      }

      if (!assignedPrinterId) {
        const candidatePrinter = await tx.printer.findFirst({
          where: {
            organizationId,
            deletedAt: null,
            OR: [{ connectorId }, { connectorId: null }],
          },
          orderBy: [{ status: "asc" }, { isDefault: "desc" }, { lastSeenAt: "desc" }],
        });
        if (candidatePrinter) {
          assignedPrinterId = candidatePrinter.id;
          resolvedPrinterObj = candidatePrinter;
        }
      }

      // Idempotent same-connector claim: refresh lease, NEVER regress advanced status back to CLAIMED.
      if (decision.action === "IDEMPOTENT_SAME_CONNECTOR") {
        const refreshedExpiresAt = new Date(now.getTime() + CLAIM_LEASE_MS);
        await tx.printJob.update({
          where: { id: jobId },
          data: {
            claimExpiresAt: refreshedExpiresAt,
            ...(assignedPrinterId && !job.printerId ? { printerId: assignedPrinterId } : {}),
          },
        });

        await syncPrinterBusyStatus(tx, organizationId, assignedPrinterId);

        const unchanged = await tx.printJob.findFirst({
          where: { id: jobId, organizationId },
          include: { files: true, printer: true },
        });

        deps.logger.info("JOB_CLAIM_IDEMPOTENT", {
          jobId,
          connectorId,
          printerId: assignedPrinterId,
          protocol: inferProtocolFromPrinter(resolvedPrinterObj),
          transition: `${job.status} -> ${job.status}`,
          fileCount: unchanged?.files?.length ?? 0,
        });

        return unchanged;
      }

      // Fresh claim or expired pre-submission lease takeover using atomic CAS updateMany.
      const expiresAt = new Date(now.getTime() + CLAIM_LEASE_MS);
      const token = randomBytes(16).toString("hex");

      const casResult = await tx.printJob.updateMany({
        where: {
          id: jobId,
          organizationId,
          OR: [
            { status: { in: ["RELEASED", "WAITING_FOR_PRINTER"] } },
            {
              status: { in: [...PRE_SUBMISSION_CLAIM_STATUSES] },
              OR: [{ claimedByConnectorId: null }, { claimExpiresAt: { lt: now } }],
            },
          ],
        },
        data: {
          status: "CLAIMED",
          printerId: assignedPrinterId,
          claimedByConnectorId: connectorId,
          claimedAt: now,
          claimExpiresAt: expiresAt,
          claimToken: token,
        },
      });

      if (casResult.count === 0) {
        deps.logger.warn("JOB_CLAIM_CAS_LOST", {
          jobId,
          connectorId,
          printerId: assignedPrinterId,
          protocol: inferProtocolFromPrinter(resolvedPrinterObj),
          transition: `${job.status} -> REJECTED_409_RACE`,
        });
        throw new Error("JOB_ALREADY_CLAIMED");
      }

      const eventNote =
        decision.action === "TAKEOVER_EXPIRED_LEASE"
          ? `Recovered expired lease from connector ${decision.previousConnectorId}; atomically claimed by connector ${connectorId}.`
          : `Job atomically claimed by connector ${connectorId} on printer ${assignedPrinterId ?? "unassigned"}.`;

      await tx.printJobEvent.create({
        data: {
          printJobId: jobId,
          fromStatus: job.status,
          toStatus: "CLAIMED",
          note: eventNote,
          metadata: {
            connectorId,
            printerId: assignedPrinterId,
            protocol: inferProtocolFromPrinter(resolvedPrinterObj),
            transition: `${job.status} -> CLAIMED`,
            leaseTakeover: decision.action === "TAKEOVER_EXPIRED_LEASE",
          },
        },
      });

      await syncPrinterBusyStatus(tx, organizationId, assignedPrinterId);

      const updatedJob = await tx.printJob.findFirst({
        where: { id: jobId, organizationId },
        include: { files: true, printer: true },
      });

      deps.logger.info("JOB_CLAIMED_SUCCESS", {
        jobId,
        connectorId,
        organizationId,
        printerId: assignedPrinterId,
        protocol: inferProtocolFromPrinter(resolvedPrinterObj),
        transition: `${job.status} -> CLAIMED`,
        fileCount: updatedJob?.files?.length ?? 0,
      });

      return updatedJob;
    }, { maxWait: 10_000, timeout: 20_000 });

    // Build signed URLs and check MongoDB GridFS metadata OUTSIDE the Postgres transaction
    const built = await buildConnectorJobPayload(claimedRow, options);
    return built.eligible ? built.payload : claimedRow;
  }

  async function recordJobEvent(
    organizationId: string,
    connectorId: string,
    jobId: string,
    event: string,
    metadata?: Record<string, any>,
    note?: string
  ) {
    const job = await deps.prisma.printJob.findFirst({
      where: { id: jobId, organizationId },
      include: { printer: true },
    });

    if (!job) throw new Error("Job not found");
    if (job.claimedByConnectorId && job.claimedByConnectorId !== connectorId) {
      throw new Error("JOB_CLAIMED_BY_ANOTHER_CONNECTOR");
    }

    const idempotencyKey = typeof metadata?.idempotencyKey === "string" ? metadata.idempotencyKey.trim() : undefined;
    if (idempotencyKey && typeof deps.prisma.printJobEvent.findMany === "function") {
      const priorEvents = await deps.prisma.printJobEvent.findMany({ where: { printJobId: jobId } });
      const duplicate = priorEvents.find(
        (ev: any) =>
          ev?.metadata?.idempotencyKey === idempotencyKey &&
          ev?.metadata?.connectorId === connectorId &&
          ev?.metadata?.eventType === event
      );
      if (duplicate) {
        deps.logger.info(`JOB_TRACE_${event}_IDEMPOTENT`, {
          jobId,
          connectorId,
          idempotencyKey,
        });
        return duplicate;
      }
    }

    const normalizedMeta = {
      ...metadata,
      ...(metadata?.errorStage ? { errorStage: normalizeErrorStage(metadata.errorStage) ?? metadata.errorStage } : {}),
      ...(metadata?.completionConfidence
        ? { completionConfidence: normalizeCompletionConfidence(metadata.completionConfidence) ?? metadata.completionConfidence }
        : {}),
    };

    const createdEvent = await deps.prisma.printJobEvent.create({
      data: {
        printJobId: jobId,
        toStatus: job.status,
        note: note || `Connector event: ${event}`,
        metadata: Object.fromEntries(
          Object.entries({
            ...normalizedMeta,
            connectorId,
            printerId: job.printerId ?? undefined,
            protocol: inferProtocolFromPrinter(job.printer) ?? undefined,
            eventType: event,
          }).filter(([_, v]) => v !== undefined)
        ),
      },
    });

    deps.logger.info(`JOB_TRACE_${event}`, {
      jobId,
      connectorId,
      printerId: job.printerId ?? null,
      protocol: inferProtocolFromPrinter(job.printer),
      transition: `${job.status} -> ${job.status}`,
    });

    return createdEvent;
  }

  /**
   * Safely recovers expired leases:
   * - Pre-submission claims (CLAIMED/PROCESSING) roll back to RELEASED/WAITING_FOR_PRINTER so another healthy terminal can process them.
   * - Post-submission in-flight jobs (PRINT_SUBMITTED/PRINTING) move to STUCK for explicit verification without duplicate auto-reprint.
   */
  async function recoverExpiredJobLeases(organizationId: string) {
    const now = deps.now();
    const expiredJobs = await deps.prisma.printJob.findMany({
      where: {
        organizationId,
        status: { in: [...ACTIVE_INFLIGHT_JOB_STATUSES] },
        claimExpiresAt: { lt: now },
      },
      include: { printer: true },
    });

    const recovered: any[] = [];
    const movedToStuck: any[] = [];

    for (const job of expiredJobs) {
      if ((PRE_SUBMISSION_CLAIM_STATUSES as readonly string[]).includes(job.status)) {
        const printerOnline = job.printer?.status === "ONLINE" || job.printer?.status === "BUSY";
        const targetStatus = job.printerId && !printerOnline ? "WAITING_FOR_PRINTER" : "RELEASED";

        const updated = await deps.prisma.$transaction(async (tx: any) => {
          const res = await tx.printJob.updateMany({
            where: {
              id: job.id,
              organizationId,
              status: job.status,
              claimExpiresAt: { lt: now },
            },
            data: {
              status: targetStatus,
              claimedByConnectorId: null,
              claimedAt: null,
              claimExpiresAt: null,
              claimToken: null,
            },
          });
          if (res.count === 0) return null;

          await tx.printJobEvent.create({
            data: {
              printJobId: job.id,
              fromStatus: job.status,
              toStatus: targetStatus,
              note: `Lease expired before print submission (previous claimant: ${job.claimedByConnectorId ?? "none"}). Safely recovered to ${targetStatus}.`,
              metadata: {
                connectorId: job.claimedByConnectorId ?? undefined,
                printerId: job.printerId ?? undefined,
                protocol: inferProtocolFromPrinter(job.printer) ?? undefined,
                transition: `${job.status} -> ${targetStatus}`,
                recoveryType: "LEASE_EXPIRY",
              },
            },
          });

          await syncPrinterBusyStatus(tx, organizationId, job.printerId);
          return tx.printJob.findFirst({ where: { id: job.id } });
        }, { maxWait: 10_000, timeout: 20_000 });

        if (updated) {
          deps.logger.warn("LEASE_EXPIRED_RECOVERED", {
            jobId: job.id,
            connectorId: job.claimedByConnectorId ?? null,
            printerId: job.printerId ?? null,
            protocol: inferProtocolFromPrinter(job.printer),
            transition: `${job.status} -> ${targetStatus}`,
          });
          recovered.push(updated);
        }
      } else if ((POST_SUBMISSION_INFLIGHT_STATUSES as readonly string[]).includes(job.status)) {
        const updated = await deps.prisma.$transaction(async (tx: any) => {
          const res = await tx.printJob.updateMany({
            where: {
              id: job.id,
              organizationId,
              status: job.status,
              claimExpiresAt: { lt: now },
            },
            data: {
              status: "STUCK",
            },
          });
          if (res.count === 0) return null;

          await tx.printJobEvent.create({
            data: {
              printJobId: job.id,
              fromStatus: job.status,
              toStatus: "STUCK",
              note: `Post-submission print lease expired (claimant: ${job.claimedByConnectorId ?? "none"}). Moved to STUCK to prevent duplicate physical printing.`,
              metadata: {
                connectorId: job.claimedByConnectorId ?? undefined,
                printerId: job.printerId ?? undefined,
                protocol: inferProtocolFromPrinter(job.printer) ?? undefined,
                transition: `${job.status} -> STUCK`,
                recoveryType: "POST_SUBMISSION_LEASE_EXPIRY",
              },
            },
          });

          await syncPrinterBusyStatus(tx, organizationId, job.printerId);
          return tx.printJob.findFirst({ where: { id: job.id } });
        }, { maxWait: 10_000, timeout: 20_000 });

        if (updated) {
          deps.logger.warn("POST_SUBMISSION_JOB_STUCK", {
            jobId: job.id,
            connectorId: job.claimedByConnectorId ?? null,
            printerId: job.printerId ?? null,
            protocol: inferProtocolFromPrinter(job.printer),
            transition: `${job.status} -> STUCK`,
          });
          movedToStuck.push(updated);
        }
      }
    }

    return { recovered, movedToStuck };
  }

  async function detectStuckJobs(organizationId: string) {
    const now = deps.now();
    const stuckThreshold = new Date(now.getTime() - 30 * 60 * 1000);

    const leaseResult = await recoverExpiredJobLeases(organizationId);

    const stalledJobs = await deps.prisma.printJob.findMany({
      where: {
        organizationId,
        status: { in: [...ACTIVE_INFLIGHT_JOB_STATUSES] },
        updatedAt: { lt: stuckThreshold },
      },
      include: { printer: true },
    });

    const newlyStuck: any[] = [];
    for (const job of stalledJobs) {
      const updated = await deps.prisma.$transaction(async (tx: any) => {
        const res = await tx.printJob.updateMany({
          where: { id: job.id, organizationId, status: job.status },
          data: { status: "STUCK" },
        });
        if (res.count === 0) return null;

        await tx.printJobEvent.create({
          data: {
            printJobId: job.id,
            fromStatus: job.status,
            toStatus: "STUCK",
            note: `Job detected as stuck after 30 minutes without updates. Explicit recovery required.`,
            metadata: {
              connectorId: job.claimedByConnectorId ?? undefined,
              printerId: job.printerId ?? undefined,
              protocol: inferProtocolFromPrinter(job.printer) ?? undefined,
              transition: `${job.status} -> STUCK`,
            },
          },
        });

        await syncPrinterBusyStatus(tx, organizationId, job.printerId);
        return tx.printJob.findFirst({ where: { id: job.id } });
      });

      if (updated) newlyStuck.push(updated);
    }

    return [...leaseResult.movedToStuck, ...newlyStuck];
  }

  async function recoverPrintJob(
    organizationId: string,
    jobId: string,
    params: {
      targetStatus: RecoveryTargetStatus;
      reason: string;
      actorUserId?: string;
    }
  ) {
    const reason = params.reason?.trim();
    if (!reason) {
      throw new Error("RECOVERY_REASON_REQUIRED");
    }

    const now = deps.now();

    return deps.prisma.$transaction(async (tx: any) => {
      const job = await tx.printJob.findFirst({
        where: { id: jobId, organizationId },
        include: { printer: true, files: true },
      });

      if (!job) throw new Error("Job not found");

      if (!canRecoverPrintJob(job.status, params.targetStatus)) {
        throw new Error(
          `INVALID_RECOVERY_TRANSITION: Cannot recover job from ${job.status} to ${params.targetStatus}`
        );
      }

      const resetsClaim =
        params.targetStatus === "RELEASED" || params.targetStatus === "WAITING_FOR_PRINTER";
      const isTerminal = params.targetStatus === "COMPLETED" || params.targetStatus === "FAILED";

      const updated = await tx.printJob.update({
        where: { id: jobId },
        data: {
          status: params.targetStatus,
          ...(resetsClaim
            ? {
                claimedByConnectorId: null,
                claimedAt: null,
                claimExpiresAt: null,
                claimToken: null,
              }
            : {
                claimExpiresAt: null,
              }),
          completedAt: isTerminal
            ? completedAtForStatus(params.targetStatus, job.completedAt, now)
            : null,
        },
        include: { files: true, printer: true },
      });

      await tx.printJobEvent.create({
        data: {
          printJobId: jobId,
          actorUserId: params.actorUserId ?? null,
          fromStatus: job.status,
          toStatus: params.targetStatus,
          note: `Explicit job recovery: ${reason}`,
          metadata: {
            connectorId: job.claimedByConnectorId ?? undefined,
            printerId: job.printerId ?? undefined,
            protocol: inferProtocolFromPrinter(job.printer) ?? undefined,
            transition: `${job.status} -> ${params.targetStatus}`,
            explicitRecovery: true,
          },
        },
      });

      await syncPrinterBusyStatus(tx, organizationId, job.printerId);

      deps.logger.info("JOB_EXPLICIT_RECOVERY", {
        jobId,
        connectorId: job.claimedByConnectorId ?? null,
        printerId: job.printerId ?? null,
        protocol: inferProtocolFromPrinter(job.printer),
        transition: `${job.status} -> ${params.targetStatus}`,
        actorUserId: params.actorUserId ?? null,
      });

      return updated;
    });
  }

  return {
    resolveConnectorTerminal,
    verifyOrganizationApiKey,
    createOrganizationApiKey,
    registerPrinter,
    processCompositeHeartbeat,
    printerHeartbeat,
    getPendingJobsForPrinter,
    getPendingJobsForOrganization,
    updatePrintJobStatusFromConnector,
    claimPrintJob,
    recordJobEvent,
    recoverExpiredJobLeases,
    detectStuckJobs,
    recoverPrintJob,
  };
}

const defaultService = createConnectorService();

export const resolveConnectorForApiRequest = defaultService.resolveConnectorTerminal;
export const verifyOrganizationApiKey = defaultService.verifyOrganizationApiKey;
export const createOrganizationApiKey = defaultService.createOrganizationApiKey;
export const registerPrinter = defaultService.registerPrinter;
export const processCompositeHeartbeat = defaultService.processCompositeHeartbeat;
export const printerHeartbeat = defaultService.printerHeartbeat;
export const getPendingJobsForPrinter = defaultService.getPendingJobsForPrinter;
export const getPendingJobsForOrganization = defaultService.getPendingJobsForOrganization;
export const updatePrintJobStatusFromConnector = defaultService.updatePrintJobStatusFromConnector;
export const claimPrintJob = defaultService.claimPrintJob;
export const recordJobEvent = defaultService.recordJobEvent;
export const recoverExpiredJobLeases = defaultService.recoverExpiredJobLeases;
export const detectStuckJobs = defaultService.detectStuckJobs;
export const recoverPrintJob = defaultService.recoverPrintJob;
