"use server";

import { unstable_rethrow } from "next/navigation";
import { listPrintQueue, releasePrintJobByOtp } from "@/services/print-queue/queue-service";
import { serializeData } from "@/lib/serialization";
import { prisma } from "@/database/client";
import { getEmployeeProfile, requireEmployeeContext } from "@/services/employee/employee-service";
import { logger } from "@/services/audit/logger";
import { hashOtp, normalizeOtp, OTP_DIGITS } from "@/services/print-jobs/otp-utils";
import { completedAtForStatus } from "@/services/print-jobs/status-utils";
import { resolveLivePrinter, setEmployeeDefaultPrinter } from "@/services/printers/resolver";
import { removePrinter, reconnectPrinter, cleanupStalePrinters } from "@/services/printers/printer-service";
import { triggerTestPrint } from "@/services/printers/test-print-service";
import { isNonPrinterHardware } from "@/services/connector/printer-heartbeat-utils";

export async function fetchLiveQueue(filters?: { status?: string; priority?: string; q?: string }) {
  const result = await listPrintQueue({
    page: 1,
    pageSize: 50,
    status: (filters?.status as any) || "all",
    priority: (filters?.priority as any) || "all",
    assigned: "all",
    q: filters?.q || "",
    sort: "createdAt",
    direction: "desc",
  });
  return serializeData(result.jobs);
}

export async function verifyOtpForReviewAction(otp: string) {
  try {
    const startedAt = Date.now();
    const { session, organization } = await requireEmployeeContext();
    const cleanOtp = normalizeOtp(otp);
    if (cleanOtp.length !== OTP_DIGITS) {
      return { success: false, error: `Please enter a valid ${OTP_DIGITS}-digit OTP code.` };
    }

    const now = new Date();
    const otpHash = hashOtp(cleanOtp);

    const [foundOtp, matchingJob] = await Promise.all([
      prisma.printJobOtp.findFirst({
        where: {
          codeHash: otpHash,
          status: "ACTIVE",
          expiresAt: { gt: now },
          printJob: { organizationId: organization.id },
        },
        select: { id: true, printJobId: true, printJob: { select: { id: true, status: true } } },
      }),
      prisma.printJob.findFirst({
        where: {
          organizationId: organization.id,
          status: { notIn: ["COMPLETED", "CANCELLED", "FAILED"] },
          otpGeneratedAt: { gt: new Date(now.getTime() - 60 * 60 * 1000) },
          OR: [{ otpCodeHash: otpHash }, { otpCode: cleanOtp }],
        },
        select: { id: true, status: true },
      })
    ]);

    const currentJob = foundOtp?.printJob ?? (foundOtp ? null : matchingJob);
    const targetJobId = currentJob?.id;
    if (!targetJobId || !currentJob) {
      return { success: false, error: "Invalid or expired collection OTP." };
    }

    let result: any = null;
    const isStatusPending = ["DRAFT", "QUEUED", "OTP_GENERATED", "PROCESSING", "READY"].includes(currentJob.status);

    if (isStatusPending) {
      const transactionResults = await prisma.$transaction([
        ...(foundOtp
          ? [
              prisma.printJobOtp.update({
                where: { id: foundOtp.id },
                data: { status: "VERIFIED", verifiedAt: now, verifiedByUserId: session.userId },
              }),
            ]
          : []),
        prisma.printJob.update({
          where: { id: targetJobId, organizationId: organization.id },
          data: {
            status: "OTP_VERIFIED",
            events: {
              create: {
                fromStatus: currentJob.status,
                toStatus: "OTP_VERIFIED",
                actorUserId: session.userId,
                note: "OTP successfully verified by employee. Job is now ready for review.",
              },
            },
          },
          include: {
            customerUser: true,
            files: true,
            printer: true,
          },
        }),
      ]);
      result = transactionResults[transactionResults.length - 1];
    } else {
      if (foundOtp) {
        const transactionResults = await prisma.$transaction([
          prisma.printJobOtp.update({
            where: { id: foundOtp.id },
            data: { status: "VERIFIED", verifiedAt: now, verifiedByUserId: session.userId },
          }),
          prisma.printJob.findFirst({
            where: { id: targetJobId, organizationId: organization.id },
            include: {
              customerUser: true,
              files: true,
              printer: true,
            },
          }),
        ]);
        result = transactionResults[transactionResults.length - 1];
      } else {
        result = await prisma.printJob.findFirst({
          where: { id: targetJobId, organizationId: organization.id },
          include: {
            customerUser: true,
            files: true,
            printer: true,
          },
        });
      }
    }

    if (!result) {
      return { success: false, error: "Invalid or expired collection OTP." };
    }

    console.info(`[OTP_REVIEW_VERIFY] completed in ${Date.now() - startedAt}ms`);
    return { success: true, job: serializeData(result) };
  } catch (err: any) {
    unstable_rethrow(err);
    return { success: false, error: err.message || "Failed to verify OTP." };
  }
}

export async function releaseJobWithUpdatedSettingsAction(
  jobId: string,
  updatedSettings: {
    color?: boolean;
    copies?: number;
    duplex?: boolean;
    paperSize?: string;
    orientation?: string;
    pageRange?: string;
    printerId?: string;
    printQuality?: string;
    scaling?: string;
    fitToPage?: boolean;
  },
  newEstimatedCost: number,
  reasonForModification?: string,
) {
  try {
    const { session, organization } = await requireEmployeeContext();

    logger.info("JOB_RELEASE_INITIATED", {
      jobId,
      organizationId: organization.id,
      actorUserId: session.userId,
      targetPrinterId: updatedSettings.printerId,
    });

    const job = await prisma.printJob.findUnique({
      where: { id: jobId, organizationId: organization.id },
      include: { printer: true, files: true },
    });

    if (!job) {
      logger.error("JOB_RELEASE_FAILED", { jobId, reason: "JOB_NOT_FOUND" });
      return { success: false, error: "Print job not found." };
    }
    if (!job.files.length || job.files.some((file) => !file.storageKey || !file.checksumSha256 || !file.storageVerifiedAt)) {
      return { success: false, error: "BINARY_MISSING" };
    }

    // currentMeta.uploadConfiguration log was here

    const currentMeta = (job.metadata as any) || {};

    // Save original settings if they aren't already saved
    if (!currentMeta.originalCustomerSettings) {
      currentMeta.originalCustomerSettings = {
        color: job.color,
        copies: job.copies,
        duplex: job.duplex,
        estimatedCost: job.estimatedCost ? Number(job.estimatedCost) : 0,
        paperSize: currentMeta.uploadConfiguration?.paperSize || "A4",
        orientation: currentMeta.uploadConfiguration?.orientation || "portrait",
        pageRange: currentMeta.uploadConfiguration?.pageRange || null,
        paperQuality: currentMeta.uploadConfiguration?.paperQuality || "standard",
        scaling: currentMeta.uploadConfiguration?.scaling || "fit",
        fitToPage: currentMeta.uploadConfiguration?.fitToPage ?? true,
      };
    }

    // Merge updatedSettings into metadata
    const uploadConfig = currentMeta.uploadConfiguration || {};
    if (updatedSettings.paperSize !== undefined) uploadConfig.paperSize = updatedSettings.paperSize;
    if (updatedSettings.orientation !== undefined)
      uploadConfig.orientation = updatedSettings.orientation;
    if (updatedSettings.pageRange !== undefined) uploadConfig.pageRange = updatedSettings.pageRange;
    if (updatedSettings.printQuality !== undefined)
      uploadConfig.paperQuality = updatedSettings.printQuality;
    if (updatedSettings.scaling !== undefined) uploadConfig.scaling = updatedSettings.scaling;
    if (updatedSettings.fitToPage !== undefined) uploadConfig.fitToPage = updatedSettings.fitToPage;

    currentMeta.uploadConfiguration = uploadConfig;
    if (reasonForModification) {
      currentMeta.modificationReason = reasonForModification;
      currentMeta.modifiedByUserId = session.userId;
      currentMeta.modifiedAt = new Date().toISOString();
    }

    // Determine printer to send to
    const candidatePrinterId = updatedSettings.printerId === ""
      ? undefined
      : (updatedSettings.printerId || job.printerId);

    let chosenPrinter: any = null;
    if (candidatePrinterId) {
      chosenPrinter = await prisma.printer.findFirst({
        where: { id: candidatePrinterId, organizationId: organization.id, deletedAt: null },
        include: { connector: true },
      });
    }

    const resolvedPrinter = await resolveLivePrinter({
      organizationId: organization.id,
      employeeId: session.userId,
      explicitPrinterId: candidatePrinterId,
    });

    // Preserve the employee's chosen printer. Never silently wipe to null when offline.
    const finalPrinterId = resolvedPrinter?.id || chosenPrinter?.id || null;

    // Job is RELEASED if verified live; otherwise WAITING_FOR_PRINTER with target printer preserved.
    const targetStatus: "RELEASED" | "WAITING_FOR_PRINTER" = resolvedPrinter
      ? "RELEASED"
      : "WAITING_FOR_PRINTER";
    const now = new Date();

    const releaseUpdates = await prisma.$transaction([
      prisma.printJob.update({
        where: { id: jobId, organizationId: organization.id },
        data: {
          color: updatedSettings.color !== undefined ? updatedSettings.color : job.color,
          copies: updatedSettings.copies !== undefined ? updatedSettings.copies : job.copies,
          duplex: updatedSettings.duplex !== undefined ? updatedSettings.duplex : job.duplex,
          estimatedCost: newEstimatedCost,
          printerId: finalPrinterId,
          status: targetStatus,
          metadata: currentMeta,
          events: {
            create: {
              fromStatus: job.status,
              toStatus: targetStatus,
              actorUserId: session.userId,
              note: `Job released after review. Changes made: Color=${updatedSettings.color}, Copies=${updatedSettings.copies}, Duplex=${updatedSettings.duplex}, Printer=${finalPrinterId || "Auto-assign"}. Reason: ${reasonForModification || "None"}`,
            },
          },
        },
      }),
    ]);
    const updatedJob = releaseUpdates[releaseUpdates.length - 1];

    logger.info("JOB_RELEASED", {
      jobId,
      organizationId: organization.id,
      toStatus: targetStatus,
      printerId: finalPrinterId,
    });

    const printerName = resolvedPrinter?.name || chosenPrinter?.name;
    const releaseMessage = targetStatus === "RELEASED"
      ? `Job approved and released to ${printerName || "live printer"}.`
      : chosenPrinter
        ? `Job assigned to "${chosenPrinter.name}". Printer is currently offline — job will print automatically once connected.`
        : "Job approved. No online printers available — job is queued waiting for an online printer.";

    return {
      success: true,
      message: releaseMessage,
      targetStatus,
      job: serializeData(updatedJob),
    };
  } catch (error: any) {
    unstable_rethrow(error);
    return { success: false, error: error.message || "Failed to release print job" };
  }
}

export async function setEmployeeDefaultPrinterAction(printerId: string) {
  try {
    const { session, organization } = await requireEmployeeContext();
    const printer = await setEmployeeDefaultPrinter(organization.id, session.userId, printerId);
    return { success: true, printer: serializeData(printer) };
  } catch (error: any) {
    unstable_rethrow(error);
    return { success: false, error: error.message || "Failed to set default printer" };
  }
}

export async function testPrintAction(printerId: string) {
  try {
    const { session, organization, user } = await requireEmployeeContext();
    const result = await triggerTestPrint({
      organizationId: organization.id,
      printerId,
      actorUserId: session.userId,
      employeeName: user.name || user.email,
    });
    return { ...result, success: true as const };
  } catch (error: any) {
    unstable_rethrow(error);
    return { success: false as const, error: error.message || "Failed to trigger test print" };
  }
}

export async function reconnectPrinterAction(printerId: string) {
  try {
    const { organization } = await requireEmployeeContext();
    const result = await reconnectPrinter(organization.id, printerId);
    return {
      success: true,
      status: result.status,
      message: result.message,
      printer: serializeData(result.printer),
    };
  } catch (error: any) {
    unstable_rethrow(error);
    return { success: false, error: error.message || "Failed to reconnect printer" };
  }
}

export async function removePrinterAction(printerId: string) {
  try {
    const { session, organization } = await requireEmployeeContext();
    const removed = await removePrinter(organization.id, printerId, session.userId);
    return { success: true, printer: serializeData(removed) };
  } catch (error: any) {
    unstable_rethrow(error);
    return { success: false, error: error.message || "Failed to remove printer" };
  }
}

export async function fetchLivePrintersAction() {
  try {
    const { organization, membership } = await requireEmployeeContext();
    await cleanupStalePrinters(organization.id);

    const [printers, connectors, jobs] = await Promise.all([
      prisma.printer.findMany({
        where: { organizationId: organization.id, deletedAt: null },
        include: {
          _count: { select: { printJobs: { where: { status: { in: ["QUEUED", "PRINTING", "WAITING_FOR_PRINTER"] } } } } },
          connector: true,
        },
        orderBy: [{ status: "asc" }, { isDefault: "desc" }, { name: "asc" }],
      }),
      prisma.connector.findMany({
        where: { organizationId: organization.id },
        orderBy: { lastSeenAt: "desc" },
      }),
      prisma.printJob.findMany({
        where: {
          organizationId: organization.id,
          status: { notIn: ["CANCELLED", "FAILED"] },
        },
        include: {
          customerUser: true,
          printer: true,
        },
        orderBy: { createdAt: "desc" },
        take: 10,
      }),
    ]);

    const genuinePrinters = (printers || []).filter((p) => !isNonPrinterHardware(p));

    return {
      success: true,
      printers: serializeData(genuinePrinters),
      connectors: serializeData(connectors),
      jobs: serializeData(jobs),
      defaultPrinterId: (membership as any)?.defaultPrinterId ?? null,
    };
  } catch (error: any) {
    unstable_rethrow(error);
    return { success: false, error: error.message || "Failed to fetch live printers" };
  }
}

export async function submitOtpAction(otp: string) {
  try {
    const result = await releasePrintJobByOtp(otp);
    return {
      success: true,
      message: result.message,
      jobId: result.jobId,
    };
  } catch (err: any) {
    unstable_rethrow(err);
    return { success: false, error: err.message || "Failed to verify OTP" };
  }
}

export async function updateJobStatusAction(jobId: string, status: string) {
  try {
    const { organization, session } = await requireEmployeeContext();
    const job = await prisma.printJob.update({
      where: { id: jobId, organizationId: organization.id },
      data: {
        status: status as any,
        completedAt: completedAtForStatus(status),
        events: {
          create: {
            actorUserId: session.userId,
            toStatus: status as any,
            note: `Status updated manually to ${status} by employee.`,
          },
        },
      },
    });
    return { success: true, job: serializeData(job) };
  } catch (error: any) {
    unstable_rethrow(error);
    return { success: false, error: error.message || "Failed to update job status" };
  }
}

export async function updateJobPriorityAction(jobId: string, priority: string) {
  try {
    const { organization } = await requireEmployeeContext();
    const job = await prisma.printJob.update({
      where: { id: jobId, organizationId: organization.id },
      data: { priority: priority as any },
    });
    return { success: true, job: serializeData(job) };
  } catch (error: any) {
    unstable_rethrow(error);
    return { success: false, error: error.message || "Failed to update priority" };
  }
}

export async function reassignJobPrinterAction(jobId: string, printerId: string | null) {
  try {
    const { organization } = await requireEmployeeContext();
    const job = await prisma.printJob.update({
      where: { id: jobId, organizationId: organization.id },
      data: { printerId },
    });
    return { success: true, job: serializeData(job) };
  } catch (error: any) {
    unstable_rethrow(error);
    return { success: false, error: error.message || "Failed to reassign printer" };
  }
}

export async function cancelJobAction(jobId: string) {
  try {
    const { organization, session } = await requireEmployeeContext();
    const job = await prisma.printJob.update({
      where: { id: jobId, organizationId: organization.id },
      data: {
        status: "CANCELLED",
        cancelledAt: new Date(),
        events: {
          create: {
            actorUserId: session.userId,
            toStatus: "CANCELLED",
            note: "Job cancelled by employee.",
          },
        },
      },
    });
    return { success: true, job: serializeData(job) };
  } catch (error: any) {
    unstable_rethrow(error);
    return { success: false, error: error.message || "Failed to cancel job" };
  }
}

export async function bulkReleaseAction(jobIds: string[]) {
  try {
    const { organization, session } = await requireEmployeeContext();
    await prisma.printJob.updateMany({
      where: { id: { in: jobIds }, organizationId: organization.id },
      data: { status: "RELEASED" },
    });
    return { success: true, message: `Successfully released ${jobIds.length} print jobs.` };
  } catch (error: any) {
    unstable_rethrow(error);
    return { success: false, error: error.message || "Failed bulk release" };
  }
}

export async function bulkCancelAction(jobIds: string[]) {
  try {
    const { organization } = await requireEmployeeContext();
    await prisma.printJob.updateMany({
      where: { id: { in: jobIds }, organizationId: organization.id },
      data: { status: "CANCELLED", cancelledAt: new Date() },
    });
    return { success: true, message: `Cancelled ${jobIds.length} jobs.` };
  } catch (error: any) {
    unstable_rethrow(error);
    return { success: false, error: error.message || "Failed bulk cancel" };
  }
}

export async function fetchLiveSettingsData() {
  try {
    const { organization, user, membership } = await getEmployeeProfile();

    const [printers, awaitingJobs] = await Promise.all([
      prisma.printer.findMany({
        where: { organizationId: organization.id, deletedAt: null },
        orderBy: [{ status: "asc" }, { name: "asc" }],
        take: 10,
      }),
      prisma.printJob.findMany({
        where: {
          organizationId: organization.id,
          status: { in: ["READY", "PRINTING", "QUEUED", "ASSIGNED"] },
        },
        include: {
          customerUser: true,
          files: true,
        },
        orderBy: {
          createdAt: "desc",
        },
        take: 20,
      })
    ]);

    return {
      success: true,
      user: serializeData(user),
      membership: serializeData(membership),
      organization: serializeData(organization),
      printers: serializeData(printers),
      jobs: serializeData(awaitingJobs),
    };
  } catch (error: any) {
    unstable_rethrow(error);
    console.error("Error fetching live settings data:", error);
    return { success: false, error: error.message || "Failed to fetch live settings data" };
  }
}
