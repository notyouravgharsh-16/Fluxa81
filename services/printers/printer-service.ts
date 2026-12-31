"use server";

import { redirect } from "next/navigation";
import { prisma } from "@/database/client";
import { createPrinterSchema } from "@/features/print-queue/schemas";
import {
  ORGANIZATION_PERMISSIONS,
  requireOrganizationPermission,
} from "@/services/authorization/guards";
import { createAuditLog } from "@/services/audit/log";
import { processWaitingJobs } from "@/services/print-queue/queue-service";
import { isNonPrinterHardware } from "@/services/connector/printer-heartbeat-utils";

const LIVE_WINDOW_MS = 120_000;

export async function cleanupStalePrinters(organizationId: string) {
  try {
    const cutoff = new Date(Date.now() - LIVE_WINDOW_MS);

    // 1. Mark stale connectors as OFFLINE
    await prisma.connector.updateMany({
      where: {
        organizationId,
        status: { not: "OFFLINE" },
        lastSeenAt: { lt: cutoff },
      },
      data: { status: "OFFLINE" },
    });

    // 2. Mark printers attached to stale/offline connectors or with expired lastSeenAt as OFFLINE
    await prisma.printer.updateMany({
      where: {
        organizationId,
        deletedAt: null,
        status: { in: ["ONLINE", "BUSY", "PAUSED"] },
        OR: [
          { lastSeenAt: { lt: cutoff } },
          { connector: { status: "OFFLINE" } },
          { connector: { lastSeenAt: { lt: cutoff } } },
        ],
      },
      data: { status: "OFFLINE" },
    });

    // 3. Purge/soft-delete non-printer peripherals (e.g., AirPods, headphones)
    const existingPrinters = await prisma.printer.findMany({
      where: { organizationId, deletedAt: null },
      select: { id: true, name: true, brand: true, model: true },
    });

    const nonPrinterIds = existingPrinters
      .filter((p) => isNonPrinterHardware(p))
      .map((p) => p.id);

    if (nonPrinterIds.length > 0) {
      await prisma.printer.updateMany({
        where: { id: { in: nonPrinterIds } },
        data: { deletedAt: new Date(), status: "OFFLINE" },
      });
    }
  } catch (error) {
    console.error("Error running cleanupStalePrinters:", error);
  }
}

type PrinterListContext = Awaited<ReturnType<typeof requireOrganizationPermission>>;

export async function listPrinters(context?: PrinterListContext) {
  try {
    const { organization } = context ?? await requireOrganizationPermission(
      ORGANIZATION_PERMISSIONS.PRINTERS_READ,
    );

    // Synchronize staleness before returning printer list
    await cleanupStalePrinters(organization.id);

    const printers = await prisma.printer.findMany({
      where: { organizationId: organization.id, deletedAt: null },
      include: { 
        _count: { select: { printJobs: { where: { status: { in: ["QUEUED", "PRINTING"] } } } } },
        connector: true,
      },
      orderBy: [{ status: "asc" }, { isDefault: "desc" }, { name: "asc" }],
    });
    
    // Ensure zero non-printer peripherals leak through
    return (printers || []).filter((p) => !isNonPrinterHardware(p));
  } catch (error) {
    console.error("Error fetching printers:", error);
    return [];
  }
}

export async function getPrinterDetails(id: string) {
  const { organization } = await requireOrganizationPermission(
    ORGANIZATION_PERMISSIONS.PRINTERS_READ,
  );
  return prisma.printer.findFirst({
    where: { id, organizationId: organization.id, deletedAt: null },
    include: {
      printJobs: {
        where: { status: { notIn: ["COMPLETED", "CANCELLED", "FAILED"] } },
        orderBy: { createdAt: "asc" },
        take: 10
      }
    }
  });
}

import { z } from "zod";

const telemetryUpdateSchema = z.object({
  status: z.enum(["ONLINE", "OFFLINE", "BUSY", "ERROR", "MAINTENANCE"]),
  health: z.enum(["GOOD", "WARNING", "CRITICAL"]).optional(),
  inkLevel: z.any().optional(),
  tonerLevel: z.any().optional(),
  paperLevels: z.any().optional(),
});

const discoveryUpsertSchema = z.object({
  name: z.string().min(1),
  brand: z.string().optional(),
  model: z.string().optional(),
  driver: z.string().optional(),
  ipAddress: z.string().optional(),
  macAddress: z.string().min(1),
  connectionType: z.enum(["USB", "WIFI", "ETHERNET", "BLUETOOTH", "IPP", "NETWORK_IP", "CLOUD"]).default("NETWORK_IP"),
  supportedFileTypes: z.array(z.string()).optional(),
  connectorId: z.string().optional(),
  reportedStatus: z.enum(["ONLINE", "OFFLINE", "BUSY", "ERROR", "MAINTENANCE", "PAUSED"]).optional(),
});

export async function updatePrinterTelemetry(id: string, data: any) {
  const { organization } = await requireOrganizationPermission(
    ORGANIZATION_PERMISSIONS.PRINTERS_WRITE,
  );

  const validated = telemetryUpdateSchema.parse(data);

  const printer = await prisma.printer.update({
    where: { id, organizationId: organization.id },
    data: {
      ...validated,
      lastSeenAt: new Date(),
    }
  });

  if (printer.status === "ONLINE") {
    await processWaitingJobs(organization.id).catch(err => console.error("Auto-process waiting jobs after telemetry update failed:", err));
  }

  return printer;
}

export async function upsertPrinterFromDiscovery(organizationId: string, printerData: any) {
  // Called by Desktop/Android Connector discovery & heartbeat
  const { reportedStatus, ...validated } = discoveryUpsertSchema.parse(printerData);

  const existing = await prisma.printer.findUnique({
    where: {
      organizationId_macAddress: {
        organizationId,
        macAddress: validated.macAddress,
      },
    },
  });

  let nextStatus: "ONLINE" | "OFFLINE" | "BUSY" | "ERROR" | "MAINTENANCE" | "PAUSED" =
    reportedStatus ?? "ONLINE";
  if (existing && (reportedStatus === undefined || reportedStatus === "ONLINE")) {
    const activeJobsCount = await prisma.printJob.count({
      where: {
        organizationId,
        printerId: existing.id,
        status: { in: ["CLAIMED", "PROCESSING", "PRINT_SUBMITTED", "PRINTING"] },
      },
    });
    if (activeJobsCount > 0 || existing.status === "BUSY") {
      nextStatus = activeJobsCount > 0 ? "BUSY" : "ONLINE";
    }
  }

  const printer = await prisma.printer.upsert({
    where: {
      organizationId_macAddress: {
        organizationId,
        macAddress: validated.macAddress,
      },
    },
    update: {
      ...validated,
      lastSeenAt: new Date(),
      status: nextStatus,
      deletedAt: null,
    },
    create: {
      organizationId,
      ...validated,
      status: nextStatus,
      lastSeenAt: new Date(),
    },
  });

  if (printer.status === "ONLINE") {
    // Automatically trigger verified/waiting jobs now that an idle printer is online.
    await processWaitingJobs(organizationId).catch((err) =>
      console.error("Auto-process waiting jobs after discovery failed:", err)
    );
  }

  return printer;
}

export async function getPrinterDashboard() {
  const { organization } = await requireOrganizationPermission(
    ORGANIZATION_PERMISSIONS.PRINTERS_READ,
  );
  const [online, busy, offline, warnings] = await prisma.$transaction([
    prisma.printer.count({
      where: { organizationId: organization.id, status: "ONLINE", deletedAt: null },
    }),
    prisma.printer.count({
      where: { organizationId: organization.id, status: "BUSY", deletedAt: null },
    }),
    prisma.printer.count({
      where: { organizationId: organization.id, status: "OFFLINE", deletedAt: null },
    }),
    prisma.printer.count({
      where: { organizationId: organization.id, health: { not: "GOOD" }, deletedAt: null },
    }),
  ]);
  return { online, busy, offline, warnings };
}

export async function createPrinterAction(formData: FormData) {
  const parsed = createPrinterSchema.safeParse({
    name: formData.get("name"),
    location: formData.get("location"),
    model: formData.get("model"),
    isColor: formData.get("isColor") === "on",
    supportsDuplex: formData.get("supportsDuplex") === "on",
  });
  if (!parsed.success) redirect("/employee/printers?error=invalid_printer");
  const { session, organization } = await requireOrganizationPermission(
    ORGANIZATION_PERMISSIONS.PRINTERS_WRITE,
  );
  const printer = await prisma.printer.create({
    data: {
      organizationId: organization.id,
      ...parsed.data,
      location: parsed.data.location || null,
      model: parsed.data.model || null,
    },
  });
  await createAuditLog({
    organizationId: organization.id,
    actorUserId: session.userId,
    action: "printer.created",
    entityType: "Printer",
    entityId: printer.id,
  });
  redirect("/employee/printers?created=1");
}

export async function registerPrinterAction(formData: FormData) {
  const parsed = createPrinterSchema.safeParse({
    name: formData.get("name"),
    location: formData.get("location"),
    model: formData.get("model"),
    isColor: formData.get("isColor") === "on",
    supportsDuplex: formData.get("supportsDuplex") === "on",
  });
  if (!parsed.success) redirect("/printers?error=invalid_printer");
  const { session, organization } = await requireOrganizationPermission(
    ORGANIZATION_PERMISSIONS.PRINTERS_WRITE,
  );
  const printer = await prisma.printer.create({
    data: {
      organizationId: organization.id,
      ...parsed.data,
      location: parsed.data.location || null,
      model: parsed.data.model || null,
    },
  });
  await createAuditLog({
    organizationId: organization.id,
    actorUserId: session.userId,
    action: "printer.created",
    entityType: "Printer",
    entityId: printer.id,
  });
  redirect("/printers?created=1");
}

export async function sendCommandToPrinter(printerId: string, jobId: string) {
  const { organization } = await requireOrganizationPermission(
    ORGANIZATION_PERMISSIONS.PRINTERS_WRITE,
  );
  
  // Update printer and job status to PRINTING
  await prisma.$transaction([
    prisma.printer.update({
      where: { id: printerId, organizationId: organization.id },
      data: { status: "BUSY" }
    }),
    prisma.printJob.update({
      where: { id: jobId, organizationId: organization.id },
      data: { 
        status: "PRINTING",
        printerId: printerId,
        processingStartedAt: new Date(),
        events: {
          create: {
            toStatus: "PRINTING",
            note: "Hardware command received from OTP release."
          }
        }
      }
    })
  ]);

  // In a real system, the printer would callback when done.
  // For the portal experience, we'll auto-complete it after a moment or just return.
}

export async function removePrinter(organizationId: string, printerId: string, actorUserId: string) {
  const printer = await prisma.printer.findFirst({
    where: { id: printerId, organizationId, deletedAt: null },
  });

  if (!printer) {
    throw new Error("Printer not found or already removed.");
  }

  // 1. Unassign queued/waiting jobs
  await prisma.printJob.updateMany({
    where: {
      organizationId,
      printerId,
      status: { in: ["QUEUED", "WAITING_FOR_PRINTER", "ASSIGNED"] },
    },
    data: {
      printerId: null,
      status: "WAITING_FOR_PRINTER",
    },
  });

  // 2. Clear defaultPrinterId preference from any memberships
  await prisma.membership.updateMany({
    where: {
      organizationId,
      defaultPrinterId: printerId,
    },
    data: {
      defaultPrinterId: null,
    },
  });

  // 3. Soft-delete the printer
  const updated = await prisma.printer.update({
    where: { id: printerId },
    data: {
      deletedAt: new Date(),
      status: "OFFLINE",
    },
  });

  // 4. Log audit entry
  await createAuditLog({
    organizationId,
    actorUserId,
    action: "printer.removed",
    entityType: "Printer",
    entityId: printerId,
    metadata: { printerName: printer.name },
  });

  return updated;
}

export async function reconnectPrinter(organizationId: string, printerId: string) {
  const printer = await prisma.printer.findFirst({
    where: { id: printerId, organizationId, deletedAt: null },
    include: { connector: true },
  });

  if (!printer) {
    throw new Error("Printer not found.");
  }

  const cutoff = new Date(Date.now() - LIVE_WINDOW_MS);
  const isConnectorActive =
    printer.connector &&
    printer.connector.status === "ONLINE" &&
    printer.connector.lastSeenAt >= cutoff;

  if (isConnectorActive) {
    const updated = await prisma.printer.update({
      where: { id: printerId },
      data: {
        status: "ONLINE",
        lastSeenAt: new Date(),
        health: "GOOD",
      },
    });

    await processWaitingJobs(organizationId).catch((err) =>
      console.error("Auto-process waiting jobs after reconnect failed:", err)
    );

    return {
      success: true,
      status: "ONLINE" as const,
      message: `Printer "${printer.name}" successfully reconnected via connector "${printer.connector?.name || printer.connector?.hostname}".`,
      printer: updated,
    };
  }

  // Connector is offline or unavailable
  const updated = await prisma.printer.update({
    where: { id: printerId },
    data: { status: "OFFLINE" },
  });

  return {
    success: true,
    status: "OFFLINE" as const,
    message: printer.connector
      ? `Connector "${printer.connector.name || printer.connector.hostname}" is currently offline. Please ensure the desktop spooler or connector service is running.`
      : `No connector assigned to printer "${printer.name}". Register the device through a live connector client.`,
    printer: updated,
  };
}
