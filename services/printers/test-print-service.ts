import { PDFDocument, rgb, StandardFonts } from "pdf-lib";
import { prisma as defaultPrisma } from "@/database/client";
import {
  uploadPrintJobFileToStorage as defaultUploadPrintJobFileToStorage,
  deleteFileFromStorage as defaultDeleteFileFromStorage,
} from "@/services/storage/supabase-storage";
import { createAuditLog as defaultCreateAuditLog } from "@/services/audit/log";
import { logger as defaultLogger } from "@/services/audit/logger";
import { createHash, randomUUID } from "node:crypto";

const LIVE_CONNECTOR_WINDOW_MS = 120_000;

export interface TestPrintServiceDeps {
  prisma: any;
  uploadPrintJobFileToStorage: typeof defaultUploadPrintJobFileToStorage;
  deleteFileFromStorage: typeof defaultDeleteFileFromStorage;
  createAuditLog: typeof defaultCreateAuditLog;
  logger: typeof defaultLogger;
  now: () => Date;
  generateId: () => string;
  generatePdfBuffer?: (printer: any, actorUserId: string, employeeName: string | undefined, timestamp: string) => Promise<Buffer>;
}

const defaultTestPrintDeps: TestPrintServiceDeps = {
  prisma: defaultPrisma,
  uploadPrintJobFileToStorage: defaultUploadPrintJobFileToStorage,
  deleteFileFromStorage: defaultDeleteFileFromStorage,
  createAuditLog: defaultCreateAuditLog,
  logger: defaultLogger,
  now: () => new Date(),
  generateId: () => randomUUID(),
};

export function isPrinterLiveForImmediateRelease(printer: {
  status: string;
  connector?: { status?: string; lastSeenAt?: Date | string | null } | null;
}, now: Date): boolean {
  if (printer.status !== "ONLINE") return false;
  if (!printer.connector) return true;
  if (printer.connector.status !== "ONLINE") return false;
  if (!printer.connector.lastSeenAt) return true;
  const lastSeen = new Date(printer.connector.lastSeenAt).getTime();
  return now.getTime() - lastSeen <= LIVE_CONNECTOR_WINDOW_MS;
}

export function createTestPrintService(overrides: Partial<TestPrintServiceDeps> = {}) {
  const deps: TestPrintServiceDeps = { ...defaultTestPrintDeps, ...overrides };

  async function triggerTestPrint(params: {
    organizationId: string;
    printerId: string;
    actorUserId: string;
    employeeName?: string;
  }) {
    const { organizationId, printerId, actorUserId, employeeName } = params;
    const now = deps.now();

    const printer = await deps.prisma.printer.findFirst({
      where: { id: printerId, organizationId, deletedAt: null },
      include: { connector: true },
    });

    if (!printer) {
      throw new Error("PRINTER_NOT_FOUND");
    }

    let fileBuffer: Buffer;
    const timestamp = now.toISOString();
    if (deps.generatePdfBuffer) {
      fileBuffer = await deps.generatePdfBuffer(printer, actorUserId, employeeName, timestamp);
    } else {
      const pdfDoc = await PDFDocument.create();
      const page = pdfDoc.addPage([595.28, 841.89]);
      const fontHelvetica = await pdfDoc.embedFont(StandardFonts.Helvetica);
      const fontHelveticaBold = await pdfDoc.embedFont(StandardFonts.HelveticaBold);
      const fontCourier = await pdfDoc.embedFont(StandardFonts.Courier);

      const { width, height } = page.getSize();

      page.drawRectangle({
        x: 40,
        y: height - 100,
        width: width - 80,
        height: 60,
        color: rgb(0.06, 0.09, 0.16),
      });

      page.drawText("FLUXA CLOUD PRINT - HARDWARE DIAGNOSTIC TEST SHEET", {
        x: 55,
        y: height - 70,
        size: 13,
        font: fontHelveticaBold,
        color: rgb(0.0, 0.94, 1.0),
      });

      page.drawText(`Generated on: ${timestamp} | Mode: Physical Verification`, {
        x: 55,
        y: height - 88,
        size: 9,
        font: fontHelvetica,
        color: rgb(0.8, 0.85, 0.9),
      });

      page.drawRectangle({
        x: 40,
        y: height - 240,
        width: width - 80,
        height: 120,
        color: rgb(0.96, 0.97, 0.99),
        borderColor: rgb(0.85, 0.88, 0.92),
        borderWidth: 1,
      });

      page.drawText("DEVICE TELEMETRY & SPECIFICATIONS", {
        x: 55,
        y: height - 135,
        size: 10,
        font: fontHelveticaBold,
        color: rgb(0.1, 0.15, 0.25),
      });

      const metadataLines = [
        `Printer Name:   ${printer.name}`,
        `Brand / Model:  ${printer.brand || "Standard"} / ${printer.model || printer.driver || "Generic"}`,
        `Connection:     ${printer.connectionType || "NETWORK_IP"} (IP: ${printer.ipAddress || "Internal/Local"})`,
        `Capabilities:   Color: ${printer.isColor ? "YES" : "NO"} | Duplex: ${printer.supportsDuplex ? "YES" : "NO"} | Max Size: ${printer.maxPageSize || "A4"}`,
        `Status/Health:  ${printer.status} / ${printer.health}`,
        `Connector:      ${printer.connector?.name || printer.connector?.hostname || (printer.connectorId ? `Connector-${printer.connectorId.slice(0, 8)}` : "Standalone Spooler")}`,
        `Requested By:   ${employeeName || "Employee"} (User ID: ${actorUserId.slice(0, 12)}...)`,
      ];

      metadataLines.forEach((line, index) => {
        page.drawText(line, {
          x: 55,
          y: height - 155 - index * 12,
          size: 8.5,
          font: fontCourier,
          color: rgb(0.2, 0.25, 0.35),
        });
      });

      const pdfBytes = await pdfDoc.save();
      fileBuffer = Buffer.from(pdfBytes);
    }

    const checksumSha256 = createHash("sha256").update(fileBuffer).digest("hex");
    const jobId = deps.generateId();
    const fileName = `test-page-${printer.id.slice(0, 8)}-${now.getTime()}.pdf`;

    // Store binary BEFORE inserting database PrintJob so a storage failure never creates an unprintable phantom job.
    const uploadResult = await deps.uploadPrintJobFileToStorage({
      organizationId,
      jobId,
      fileBuffer,
      fileName,
      mimeType: "application/pdf",
    });

    const liveOnline = isPrinterLiveForImmediateRelease(printer, now);
    const targetStatus: "RELEASED" | "WAITING_FOR_PRINTER" = liveOnline
      ? "RELEASED"
      : "WAITING_FOR_PRINTER";

    let printJob: any;
    try {
      printJob = await deps.prisma.$transaction(async (tx: any) => {
        const created = await tx.printJob.create({
          data: {
            id: jobId,
            organizationId,
            printerId: printer.id,
            customerUserId: actorUserId,
            title: `FLUXA Diagnostic Test Page - ${printer.name}`,
            status: targetStatus,
            fileType: "PDF",
            pageCount: 1,
            color: printer.isColor,
            duplex: false,
            copies: 1,
            estimatedCost: 0,
            priority: "NORMAL",
            metadata: {
              isTestPrint: true,
              requestedByUserId: actorUserId,
              protocol: printer.driver || printer.connectionType || "UNKNOWN",
            },
            files: {
              create: {
                fileName,
                fileSize: fileBuffer.length,
                mimeType: "application/pdf",
                storageKey: uploadResult.storageKey,
                checksumSha256: uploadResult.checksumSha256 || checksumSha256,
                status: "READY",
                storageVerifiedAt: now,
              },
            },
            events: {
              create: [
                {
                  fromStatus: null,
                  toStatus: "QUEUED",
                  actorUserId,
                  note: "Diagnostic test page generated and verified in GridFS storage.",
                  metadata: {
                    printerId: printer.id,
                    connectorId: printer.connectorId ?? undefined,
                    protocol: printer.driver || printer.connectionType || undefined,
                    transition: "NEW -> QUEUED",
                  },
                },
                {
                  fromStatus: "QUEUED",
                  toStatus: targetStatus,
                  actorUserId,
                  note:
                    targetStatus === "RELEASED"
                      ? `Printer "${printer.name}" is online; test page released for connector polling.`
                      : `Printer "${printer.name}" is currently ${printer.status}; test page queued waiting for printer.`,
                  metadata: {
                    printerId: printer.id,
                    connectorId: printer.connectorId ?? undefined,
                    protocol: printer.driver || printer.connectionType || undefined,
                    transition: `QUEUED -> ${targetStatus}`,
                  },
                },
              ],
            },
          },
          include: { files: true },
        });
        return created;
      });
    } catch (dbErr) {
      await deps.deleteFileFromStorage(uploadResult.storageKey).catch(() => undefined);
      throw dbErr;
    }

    deps.logger.info("TEST_PRINT_CREATED", {
      jobId: printJob.id,
      connectorId: printer.connectorId ?? null,
      printerId: printer.id,
      protocol: printer.driver || printer.connectionType || null,
      transition: `QUEUED -> ${targetStatus}`,
    });

    await deps.createAuditLog({
      organizationId,
      actorUserId,
      action: "printer.test_print_requested",
      entityType: "Printer",
      entityId: printer.id,
      metadata: {
        jobId: printJob.id,
        printerName: printer.name,
        checksumSha256: uploadResult.checksumSha256 || checksumSha256,
        fileSize: fileBuffer.length,
        status: targetStatus,
      },
    });

    return {
      success: true as const,
      jobId: printJob.id,
      printerName: printer.name,
      status: targetStatus,
      checksumSha256: uploadResult.checksumSha256 || checksumSha256,
      fileSize: fileBuffer.length,
      softwareVerified: true,
      message:
        targetStatus === "RELEASED"
          ? `Diagnostic test page released to ${printer.name} for connector pickup.`
          : `Diagnostic test page queued waiting for ${printer.name} (currently ${printer.status}).`,
    };
  }

  /**
   * Transitions any legacy or waiting QUEUED test-print jobs through a valid release path
   * once their assigned printer (or an idle online org printer) is online.
   */
  async function releaseQueuedTestPrints(organizationId: string) {
    const now = deps.now();
    const queuedTests = await deps.prisma.printJob.findMany({
      where: {
        organizationId,
        status: "QUEUED",
        title: { startsWith: "FLUXA Diagnostic Test Page" },
      },
      include: {
        printer: { include: { connector: true } },
        files: true,
      },
      orderBy: { createdAt: "asc" },
    });

    const transitioned: any[] = [];
    for (const job of queuedTests) {
      const hasValidFiles =
        job.files?.length > 0 &&
        job.files.every((f: any) => Boolean(f.storageKey && f.checksumSha256 && f.storageVerifiedAt));
      if (!hasValidFiles) continue;

      let targetPrinter = job.printer;
      if (!targetPrinter) {
        targetPrinter = await deps.prisma.printer.findFirst({
          where: { organizationId, status: "ONLINE", deletedAt: null },
          include: { connector: true },
          orderBy: [{ isDefault: "desc" }, { lastSeenAt: "desc" }],
        });
      }

      const targetStatus: "RELEASED" | "WAITING_FOR_PRINTER" =
        targetPrinter && isPrinterLiveForImmediateRelease(targetPrinter, now)
          ? "RELEASED"
          : "WAITING_FOR_PRINTER";

      const updated = await deps.prisma.$transaction(async (tx: any) => {
        const cas = await tx.printJob.updateMany({
          where: { id: job.id, organizationId, status: "QUEUED" },
          data: {
            status: targetStatus,
            ...(targetPrinter ? { printerId: targetPrinter.id } : {}),
          },
        });
        if (cas.count === 0) return null;

        await tx.printJobEvent.create({
          data: {
            printJobId: job.id,
            fromStatus: "QUEUED",
            toStatus: targetStatus,
            note: `Test print transitioned QUEUED -> ${targetStatus}.`,
            metadata: {
              printerId: targetPrinter?.id ?? undefined,
              connectorId: targetPrinter?.connectorId ?? undefined,
              protocol: targetPrinter?.driver || targetPrinter?.connectionType || undefined,
              transition: `QUEUED -> ${targetStatus}`,
            },
          },
        });

        return tx.printJob.findFirst({ where: { id: job.id }, include: { files: true, printer: true } });
      });

      if (updated) {
        deps.logger.info("TEST_PRINT_RELEASED", {
          jobId: updated.id,
          connectorId: targetPrinter?.connectorId ?? null,
          printerId: targetPrinter?.id ?? null,
          protocol: targetPrinter?.driver || targetPrinter?.connectionType || null,
          transition: `QUEUED -> ${targetStatus}`,
        });
        transitioned.push(updated);
      }
    }

    return transitioned;
  }

  return {
    triggerTestPrint,
    releaseQueuedTestPrints,
  };
}

const defaultService = createTestPrintService();

export const triggerTestPrint = defaultService.triggerTestPrint;
export const releaseQueuedTestPrints = defaultService.releaseQueuedTestPrints;
