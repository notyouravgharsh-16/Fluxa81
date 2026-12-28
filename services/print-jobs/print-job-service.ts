import type { PrintJobStatus } from "@prisma/client";
import { redirect } from "next/navigation";
import { prisma } from "@/database/client";
import { createPrintJobSchema, printJobQuerySchema } from "@/features/print-jobs/schemas";
import { normalizePrintJobStorageKey } from "@/features/print-jobs/storage-keys";
import type { CreatePrintJobInput, PrintJobQuery } from "@/features/print-jobs/schemas";
import { createAuditLog } from "@/services/audit/log";
import { estimateUploadCost } from "@/features/customer/upload-schemas";
import { requireCustomerContext } from "@/services/customer/customer-service";
import { getOrganizationPricing } from "@/services/pricing/pricing-service";
import { generateOtpCode, hashOtp, OTP_TTL_MINUTES } from "@/services/print-jobs/otp-utils";
import { createNotification } from "@/services/notifications/notification-service";
import { logger } from "@/services/audit/logger";
import { createOcrJob, processOcrJob } from "@/services/ocr/ocr-service";
import { completedAtForStatus } from "@/services/print-jobs/status-utils";
import {
  verifyFileOwnership,
  checkFileExists,
  getStoredFileMetadata,
} from "@/services/storage/supabase-storage";

import { getPrintJobLifecycle } from "@/services/print-jobs/lifecycle";
export { getPrintJobLifecycle };

type CustomerDashboardContext = Awaited<ReturnType<typeof requireCustomerContext>>;

export async function getCustomerDashboard(context?: CustomerDashboardContext) {
  const { session, organization } = context ?? await requireCustomerContext();
  const [recentJobs, activeJobs, completedJobs, unreadNotifications] = await prisma.$transaction([
    prisma.printJob.findMany({
      where: {
        organizationId: organization.id,
        customerUserId: session.userId,
        OR: [
          { status: { not: "OTP_GENERATED" } },
          { otpHistory: { some: { status: "ACTIVE", expiresAt: { gt: new Date() } } } },
        ],
      },
      include: { files: true, otpHistory: { where: { status: "ACTIVE", expiresAt: { gt: new Date() } }, take: 1 } },
      orderBy: { createdAt: "desc" },
      take: 5,
    }),
    prisma.printJob.count({
      where: {
        organizationId: organization.id,
        customerUserId: session.userId,
        status: { notIn: ["COMPLETED", "CANCELLED", "FAILED"] },
      },
    }),
    prisma.printJob.count({
      where: {
        organizationId: organization.id,
        customerUserId: session.userId,
        status: "COMPLETED",
      },
    }),
    prisma.customerNotification.count({
      where: { organizationId: organization.id, userId: session.userId, status: "UNREAD" },
    }),
  ]);
  return { recentJobs, activeJobs, completedJobs, unreadNotifications };
}

export async function listCustomerPrintJobs(input: PrintJobQuery) {
  const { session, organization } = await requireCustomerContext();
  const query = printJobQuerySchema.parse(input);
  const skip = (query.page - 1) * query.pageSize;
  const where = {
    organizationId: organization.id,
    customerUserId: session.userId,
    ...(query.status === "all" ? {} : { status: query.status }),
    ...(query.q ? { title: { contains: query.q, mode: "insensitive" as const } } : {}),
  };
  const [jobs, total] = await prisma.$transaction([
    prisma.printJob.findMany({
      where,
      include: { files: true, organization: { select: { name: true } } },
      orderBy: { createdAt: "desc" },
      skip,
      take: query.pageSize,
    }),
    prisma.printJob.count({ where }),
  ]);
  return {
    jobs,
    total,
    page: query.page,
    pageSize: query.pageSize,
    pageCount: Math.max(1, Math.ceil(total / query.pageSize)),
  };
}

export async function getCustomerPrintJob(jobId: string) {
  let orgId: string | undefined = undefined;
  let userId: string | undefined = undefined;
  try {
    const { session, organization } = await requireCustomerContext();
    orgId = organization.id;
    userId = session.userId;
  } catch (err: any) {
    const isRedirect =
      err?.message === "NEXT_REDIRECT" ||
      (typeof err?.digest === "string" && err.digest.startsWith("NEXT_REDIRECT"));
    if (!isRedirect) {
      throw err;
    }
  }

  return prisma.printJob.findFirst({
    where: {
      id: jobId,
      ...(orgId
        ? { organizationId: orgId }
        : {}),
      ...(userId
        ? { OR: [{ customerUserId: userId }, { customerUserId: null }] }
        : { customerUserId: null }),
    },
    include: {
      files: true,
      otpHistory: {
        orderBy: { createdAt: "desc" },
        select: {
          id: true,
          status: true,
          expiresAt: true,
          verifiedAt: true,
          revokedAt: true,
          createdAt: true,
        },
      },
      events: { orderBy: { createdAt: "asc" }, include: { actorUser: true } },
      notifications: true,
      activities: { orderBy: { createdAt: "desc" } },
    },
  });
}

export async function createCustomerPrintJob(input: CreatePrintJobInput) {
  let session: any = null;
  let organizationId: string | undefined = undefined;
  let actorUserId: string | undefined = undefined;

  try {
    const context = await requireCustomerContext();
    session = context.session;
    actorUserId = session.userId;
  } catch (err: any) {
    const isRedirect =
      err?.message === "NEXT_REDIRECT" ||
      (typeof err?.digest === "string" && err.digest.startsWith("NEXT_REDIRECT"));
    if (!isRedirect) {
      throw err;
    }
  }

  if (input.organizationId) {
    const targetOrg = await prisma.organization.findFirst({
      where: { id: input.organizationId, status: "ACTIVE", deletedAt: null },
    });
    if (!targetOrg) {
      throw new Error("Selected print shop is invalid or inactive.");
    }
    organizationId = targetOrg.id;
  } else if (session?.userId) {
    const context = await requireCustomerContext().catch(() => null);
    if (context?.organization?.id) {
      organizationId = context.organization.id;
    }
  }

  if (!organizationId) {
    throw new Error("Please select a valid print shop for your print job.");
  }

  const pricing = await getOrganizationPricing(organizationId!);
  const calculatedCost = estimateUploadCost(input, pricing);

  const code = generateOtpCode();
  const codeHash = hashOtp(code);
  const otpExpiresAt = new Date(Date.now() + OTP_TTL_MINUTES * 60 * 1000);

  if (!input.files?.length) throw new Error("BINARY_MISSING: a print job requires at least one uploaded binary.");
  // A printable job is never metadata-only: every submitted reference must resolve and match stored bytes.
  const verifiedFiles: Array<{
    fileName: string;
    fileSize: number;
    mimeType: string;
    storageKey: string;
    checksumSha256: string;
    previewUrl: string | null;
  }> = [];

  for (const f of input.files) {
    if (!f.storageKey || !f.checksumSha256) {
      throw new Error("BINARY_MISSING: upload the actual file before creating the print job.");
    }
    const normalizedKey = normalizePrintJobStorageKey(f.storageKey);
    if (!normalizedKey) {
      throw new Error("BINARY_MISSING: invalid storage key for uploaded file.");
    }
    const [isOwner, exists, storedMeta] = await Promise.all([
      verifyFileOwnership(normalizedKey, organizationId),
      checkFileExists(normalizedKey),
      getStoredFileMetadata(normalizedKey, organizationId),
    ]);
    if (!isOwner || !exists || !storedMeta) {
      logger.error("FILE_OWNERSHIP_MISMATCH", {
        expectedOrg: organizationId,
        actualKey: normalizedKey,
      });
      throw new Error("One or more files belong to a different organization or are invalid.");
    }
    if (
      storedMeta.checksumSha256 &&
      storedMeta.checksumSha256.toLowerCase() !== f.checksumSha256.toLowerCase()
    ) {
      logger.error("FILE_CHECKSUM_MISMATCH", {
        expectedOrg: organizationId,
        actualKey: normalizedKey,
      });
      throw new Error("BINARY_CORRUPTED: uploaded file checksum does not match stored binary.");
    }
    verifiedFiles.push({
      fileName: f.fileName,
      fileSize: storedMeta.length,
      mimeType: f.mimeType,
      storageKey: normalizedKey,
      checksumSha256: storedMeta.checksumSha256 || f.checksumSha256,
      previewUrl: f.previewUrl || null,
    });
  }

  const now = new Date();
  const job = await prisma.printJob.create({
    data: {
      id: input.id,
      organizationId: organizationId!,
      customerUserId: actorUserId,
      title: input.title,
      description: input.description || null,
      copies: input.copies,
      color: input.color,
      duplex: input.duplex,
      pageCount: input.pageCount ?? (input.files ? input.files.reduce((a, f) => a + (f.pageCount || 1), 0) : 1),
      // Always compute cost server-side rather than trusting client-supplied totals.
      estimatedCost: calculatedCost,
      otpCode: code,
      otpCodeHash: codeHash,
      otpGeneratedAt: now,
      queuedAt: now,
      metadata: {
        uploadConfiguration: {
          paperSize: input.paperSize,
          orientation: input.orientation,
          pageRange: input.pageRange || null,
          paperQuality: input.paperQuality,
          specialInstructions: input.specialInstructions || null,
          fileHistory: input.fileHistory || null,
        },
      },
      events: {
        create: {
          actorUserId: actorUserId,
          toStatus: "QUEUED",
          note: "Print job created and queued for processing.",
        },
      },
      status: "QUEUED",
      activities: actorUserId ? {
        create: {
          id: crypto.randomUUID(),
          organizationId: organizationId!,
          userId: actorUserId,
          action: "print_job.created",
          description: `Created print job ${input.title}`,
        },
      } : undefined,
      otpHistory: {
        create: {
          code,
          codeHash,
          generatedByUserId: actorUserId,
          expiresAt: otpExpiresAt,
        },
      },
      files: {
        create: verifiedFiles.map((f) => ({
          fileName: f.fileName,
          fileSize: f.fileSize,
          mimeType: f.mimeType,
          storageKey: f.storageKey,
          checksumSha256: f.checksumSha256,
          storageVerifiedAt: now,
          previewUrl: f.previewUrl,
          status: "UPLOADED",
          progress: 100,
        })),
      },
    },
  });
  
  logger.info("JOB_CREATED", {
    jobId: job.id,
    organizationId: job.organizationId,
    customerUserId: job.customerUserId,
    fileCount: input.files?.length || 0,
    initialStatus: job.status,
  });

  if (actorUserId) {
    await Promise.all([
      createAuditLog({
        organizationId: organizationId!,
        actorUserId: actorUserId,
        action: "print_job.created",
        entityType: "PrintJob",
        entityId: job.id,
      }),
      createNotification({
        organizationId: organizationId!,
        audience: "ORGANIZATION",
        type: "NEW_JOB",
        title: "New print job submitted",
        message: `A customer created ${job.title}.`,
        entityType: "PrintJob",
        entityId: job.id,
      }),
      createNotification({
        organizationId: organizationId!,
        userId: actorUserId,
        type: "NEW_JOB",
        title: "Document Submitted",
        message: `Your document "${job.title}" has been successfully submitted for printing.`,
        entityType: "PrintJob",
        entityId: job.id,
      }),
    ]);
  } else {
    // Only send to organization
    await createNotification({
      organizationId: organizationId!,
      audience: "ORGANIZATION",
      type: "NEW_JOB",
      title: "New print job submitted",
      message: `An anonymous customer created ${job.title}.`,
      entityType: "PrintJob",
      entityId: job.id,
    });
  }

  // Auto-trigger OCR for each file to ensure correct page count and pricing validation
  const dbFiles = await prisma.printJobFile.findMany({
    where: { printJobId: job.id }
  });

  if (dbFiles.length > 0 && actorUserId) {
    for (const file of dbFiles) {
      try {
        const ocrJob = await createOcrJob(organizationId!, actorUserId, {
          printJobFileId: file.id,
          priority: "HIGH",
          timeoutMs: 60000,
          maxAttempts: 3,
          requestedFeatures: {
            extractText: true,
            analyzeLayout: true,
            detectBlankPages: true,
            detectDuplicatePages: true,
            estimatePrintMetrics: true,
          }
        });
        
        // Non-blocking trigger of the OCR process
        processOcrJob(organizationId!, actorUserId, { ocrJobId: ocrJob.id })
          .catch(err => logger.error("AUTO_OCR_TRIGGER_FAILED", { jobId: job.id, fileId: file.id, error: err.message }));
      } catch (err) {
        logger.error("OCR_CREATION_FAILED", { jobId: job.id, fileId: file.id, error: (err as any).message });
      }
    }
  }

  return job;
}

export async function transitionPrintJob(jobId: string, toStatus: PrintJobStatus, note?: string) {
  const { session, organization } = await requireCustomerContext();
  const current = await prisma.printJob.findFirst({
    where: { id: jobId, organizationId: organization.id, customerUserId: session.userId },
  });
  if (!current) throw new Error("Print job not found.");
  const job = await prisma.printJob.update({
    where: { id: current.id },
    data: {
      status: toStatus,
      completedAt: completedAtForStatus(toStatus, current.completedAt),
      collectedAt: toStatus === "COLLECTED" ? new Date() : current.collectedAt,
      events: {
        create: { actorUserId: session.userId, fromStatus: current.status, toStatus, note },
      },
      activities: {
        create: {
          organizationId: organization.id,
          userId: session.userId,
          action: "print_job.status_changed",
          description: `Print job moved from ${current.status} to ${toStatus}`,
        },
      },
    },
  });

  await createNotification({
    organizationId: organization.id,
    userId: session.userId,
    type: "JOB_STATUS_UPDATED",
    title: toStatus === "COMPLETED" ? "Printing Completed" : "Print Job Updated",
    message: toStatus === "COMPLETED" 
      ? `Success! Your document "${current.title}" has been successfully printed.` 
      : `Your job "${current.title}" is now ${toStatus.replaceAll("_", " ").toLowerCase()}.`,
    entityType: "PrintJob",
    entityId: job.id,
  });
  await createAuditLog({
    organizationId: organization.id,
    actorUserId: session.userId,
    action: "print_job.status_changed",
    entityType: "PrintJob",
    entityId: job.id,
    metadata: { fromStatus: current.status, toStatus },
  });
  return job;
}

// createPrintJobAction has been moved to services/print-jobs/actions.ts
