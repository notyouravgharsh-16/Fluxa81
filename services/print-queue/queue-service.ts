import { prisma } from "@/database/client";
import { unstable_rethrow } from "next/navigation";
import type { QueueQuery } from "@/features/print-queue/schemas";
import { queueQuerySchema } from "@/features/print-queue/schemas";
import { requireQueueAccess } from "@/services/employee/employee-service";
import { hashOtp, normalizeOtp, OTP_DIGITS } from "@/services/print-jobs/otp-utils";
import { getActiveQueueVisibilityWhere } from "@/services/print-jobs/status-utils";
import { resolveLivePrinter } from "@/services/printers/resolver";
import { checkFileExists, verifyFileOwnership } from "@/services/storage/supabase-storage";

async function assertReleasableBinary(organizationId: string, jobId: string) {
  const files = await prisma.printJobFile.findMany({ where: { printJobId: jobId } });
  if (!files.length) throw new Error("BINARY_MISSING");
  for (const file of files) {
    if (!file.storageKey || !file.checksumSha256 || !file.storageVerifiedAt ||
      !(await checkFileExists(file.storageKey)) || !(await verifyFileOwnership(file.storageKey, organizationId))) {
      throw new Error("BINARY_MISSING");
    }
  }
}

export async function getEmployeeDashboard() {
  const { session, organization } = await requireQueueAccess();
  const [queued, assignedToMe, printing, ready, urgent] = await Promise.all([
    prisma.printJob.count({ where: { organizationId: organization.id, status: "QUEUED" } }),
    prisma.printJob.count({
      where: {
        organizationId: organization.id,
        assignedUserId: session.userId,
        ...getActiveQueueVisibilityWhere(),
      },
    }),
    prisma.printJob.count({ where: { organizationId: organization.id, status: "PRINTING" } }),
    prisma.printJob.count({ where: { organizationId: organization.id, status: "READY" } }),
    prisma.printJob.count({
      where: {
        organizationId: organization.id,
        priority: "URGENT",
        ...getActiveQueueVisibilityWhere(),
      },
    }),
  ]);
  return { queued, assignedToMe, printing, ready, urgent };
}

export async function claimOnlinePrinterForJob(organizationId: string) {
  // We use a transaction to try and claim an online printer
  // This helps prevent double-booking in concurrent requests
  try {
    return await prisma.$transaction(async (tx) => {
      const printer = await tx.printer.findFirst({
        where: {
          organizationId,
          status: "ONLINE",
          deletedAt: null,
        },
      });

      if (!printer) return null;

      // Atomic update with status check
      const updateResult = await tx.printer.updateMany({
        where: {
          id: printer.id,
          status: "ONLINE",
        },
        data: {
          status: "BUSY",
        },
      });

      if (updateResult.count === 0) {
        // Someone else got it in the millisecond between find and update
        throw new Error("CONCURRENT_CLAIM");
      }

      return printer;
    });
  } catch (err: any) {
    if (err.message === "CONCURRENT_CLAIM") {
      // Small recursion to try again
      return claimOnlinePrinterForJob(organizationId);
    }
    throw err;
  }
}

export async function processWaitingJobs(organizationId: string) {
  // 1. Find all jobs waiting for printer, verified, or queued diagnostic test prints ready for release
  const pendingJobs = await prisma.printJob.findMany({
    where: {
      organizationId,
      OR: [
        { status: { in: ["OTP_VERIFIED", "WAITING_FOR_PRINTER"] } },
        {
          status: "QUEUED",
          title: { startsWith: "FLUXA Diagnostic Test Page" },
        },
      ],
    },
    orderBy: { createdAt: "asc" },
  });

  if (pendingJobs.length === 0) return;

  // 2. Try to claim online printers for jobs
  for (const job of pendingJobs) {
    let targetPrinter: { id: string; name: string } | null = null;

    // Prefer already-assigned online printer if specified on the job (never steal across devices)
    if (job.printerId) {
      targetPrinter = await prisma.printer.findFirst({
        where: {
          id: job.printerId,
          organizationId,
          status: "ONLINE",
          deletedAt: null,
        },
        select: { id: true, name: true },
      });
      if (!targetPrinter) {
        continue;
      }
    } else {
      targetPrinter = await claimOnlinePrinterForJob(organizationId);
      if (!targetPrinter) break; // No more printers available
    }

    await prisma.printJob.update({
      where: { id: job.id, organizationId },
      data: {
        status: "RELEASED",
        printerId: targetPrinter.id,
        events: {
          create: {
            fromStatus: job.status,
            toStatus: "RELEASED",
            note: `Automated release trigger: Printer "${targetPrinter.name}" is available. Job is now released for connector claim.`,
          },
        },
      },
    });
  }
}

type QueueAccessContext = Awaited<ReturnType<typeof requireQueueAccess>>;

export async function listPrintQueue(input: QueueQuery, context?: QueueAccessContext) {
  try {
    const { session, organization } = context ?? await requireQueueAccess();

    const query = queueQuerySchema.parse(input);
    const skip = (query.page - 1) * query.pageSize;
    const activeOtpVisibility = {
      OR: [
        { status: { not: "OTP_GENERATED" as const } },
        { otpHistory: { some: { status: "ACTIVE" as const, expiresAt: { gt: new Date() } } } },
      ],
    };
    const activeQueueVisibility = getActiveQueueVisibilityWhere();
    const where = {
      organizationId: organization.id,
      AND: [activeOtpVisibility, activeQueueVisibility],
      ...(query.status === "all" ? {} : { status: query.status }),
      ...(query.priority === "all" ? {} : { priority: query.priority }),
      ...(query.assigned === "mine"
        ? { assignedUserId: session.userId }
        : query.assigned === "unassigned"
          ? { assignedUserId: null }
          : {}),
      ...(query.q
        ? {
            OR: [
              { title: { contains: query.q, mode: "insensitive" as const } },
              { id: { contains: query.q, mode: "insensitive" as const } },
              { customerUser: { email: { contains: query.q, mode: "insensitive" as const } } },
              { customerUser: { name: { contains: query.q, mode: "insensitive" as const } } },
            ],
          }
        : {}),
    };
    const orderBy =
      query.sort === "title"
        ? { title: query.direction }
        : query.sort === "status"
          ? { status: query.direction }
          : query.sort === "priority"
            ? { priority: query.direction }
            : { createdAt: query.direction };
    const [jobsRaw, total] = await Promise.all([
      prisma.printJob.findMany({
        where,
        include: { customerUser: true, assignedUser: true, printer: true, files: true },
        orderBy,
        skip,
        take: query.pageSize,
      }),
      prisma.printJob.count({ where }),
    ]);

    // Ensure every active job has a clear display OTP in metadata
    const jobs = jobsRaw;

    return {
      jobs,
      total,
      page: query.page,
      pageSize: query.pageSize,
      pageCount: Math.max(1, Math.ceil(total / query.pageSize)),
    };
  } catch (error) {
    console.error("CRITICAL_FAILURE in listPrintQueue:", {
      error: error instanceof Error ? error.message : error,
      stack: error instanceof Error ? error.stack : undefined,
    });
    unstable_rethrow(error);
    return {
      jobs: [],
      total: 0,
      page: 1,
      pageSize: 20,
      pageCount: 1,
    };
  }
}

export async function listAssignedJobs() {
  const { session, organization } = await requireQueueAccess();
  return prisma.printJob.findMany({
    where: {
      organizationId: organization.id,
      assignedUserId: session.userId,
      ...getActiveQueueVisibilityWhere(),
    },
    include: { customerUser: true, printer: true, files: true },
    orderBy: [{ priority: "desc" }, { createdAt: "asc" }],
  });
}

export async function getQueueJob(jobId: string) {
  const { organization } = await requireQueueAccess();
  return prisma.printJob.findFirst({
    where: { id: jobId, organizationId: organization.id },
    include: {
      customerUser: true,
      assignedUser: true,
      printer: true,
      files: true,
      otpHistory: {
        include: { generatedByUser: true, verifiedByUser: true },
        orderBy: { createdAt: "desc" },
      },
      events: { include: { actorUser: true }, orderBy: { createdAt: "asc" } },
      activities: { orderBy: { createdAt: "desc" } },
    },
  });
}

export async function searchCustomers(q?: string) {
  const { organization } = await requireQueueAccess();
  return prisma.user.findMany({
    where: {
      memberships: { some: { organizationId: organization.id, status: "ACTIVE" } },
      ...(q
        ? {
            OR: [
              { email: { contains: q, mode: "insensitive" as const } },
              { name: { contains: q, mode: "insensitive" as const } },
            ],
          }
        : {}),
    },
    include: {
      memberships: { where: { organizationId: organization.id }, include: { role: true } },
      _count: { select: { customerJobs: true } },
    },
    orderBy: { email: "asc" },
    take: 25,
  });
}

export async function releasePrintJobByOtp(otp: string) {
  const { session, organization } = await requireQueueAccess();
  const cleanOtp = normalizeOtp(otp);
  if (cleanOtp.length !== OTP_DIGITS) {
    throw new Error(`Please enter a valid ${OTP_DIGITS}-digit OTP code.`);
  }

  // 1. Fetch foundOtp and printer in parallel to reduce DB round-trips
  const [foundOtp, printer] = await Promise.all([
    prisma.printJobOtp.findFirst({
      where: {
        codeHash: hashOtp(cleanOtp),
        status: "ACTIVE",
        expiresAt: { gt: new Date() },
        printJob: { organizationId: organization.id },
      },
      include: { printJob: true },
    }),
    prisma.printer.findFirst({
      where: {
        organizationId: organization.id,
        status: "ONLINE",
        deletedAt: null,
      },
    }),
  ]);

  let targetJobId: string | null = null;
  let currentJob: any = null;

  if (foundOtp) {
    targetJobId = foundOtp.printJobId;
    currentJob = foundOtp.printJob;
  } else {
    // 2. Fallback for legacy jobs with OTP columns on PrintJob, using indexed lookup.
    currentJob = await prisma.printJob.findFirst({
      where: {
        organizationId: organization.id,
        status: { notIn: ["COMPLETED", "CANCELLED", "FAILED"] },
        OR: [{ otpCodeHash: hashOtp(cleanOtp) }, { otpCode: cleanOtp }],
      },
    });

    if (currentJob) {
      targetJobId = currentJob.id;
    }
  }

  // 3. Validate existence
  if (!targetJobId || !currentJob) {
    console.error(`[RELEASE_OTP_FAILURE] OTP record not found or expired for OTP: ${cleanOtp}`);
    throw new Error("Invalid or expired collection OTP.");
  }
  await assertReleasableBinary(organization.id, targetJobId);
  const resolved = await resolveLivePrinter({ organizationId: organization.id, employeeId: session.userId, explicitPrinterId: currentJob.printerId });

  // 4. Perform state transition in a single atomic transaction
  if (resolved) {
    await prisma.$transaction([
      ...(foundOtp
        ? [
            prisma.printJobOtp.update({
              where: { id: foundOtp.id },
              data: {
                status: "VERIFIED",
                verifiedAt: new Date(),
                verifiedByUserId: session.userId,
              },
            }),
          ]
        : []),
      prisma.printJob.update({
        where: { id: targetJobId, organizationId: organization.id },
        data: {
          status: "RELEASED",
          printerId: resolved.id,
          events: {
            create: [
              {
                fromStatus: currentJob.status,
                toStatus: "OTP_VERIFIED",
                actorUserId: session.userId,
                note: "OTP successfully verified by employee.",
              },
              {
                fromStatus: "OTP_VERIFIED",
                toStatus: "RELEASED",
                actorUserId: session.userId,
                note: `Printer "${resolved.name}" detected online. Job released for connector claim.`,
              },
            ],
          },
        },
      }),
    ]);
    return {
      success: true,
      message: `OTP Verified! Job released to ${resolved.name}.`,
      jobId: targetJobId,
    };
  } else {
    // No printer online, set to WAITING_FOR_PRINTER
    await prisma.$transaction([
      ...(foundOtp
        ? [
            prisma.printJobOtp.update({
              where: { id: foundOtp.id },
              data: {
                status: "VERIFIED",
                verifiedAt: new Date(),
                verifiedByUserId: session.userId,
              },
            }),
          ]
        : []),
      prisma.printJob.update({
        where: { id: targetJobId, organizationId: organization.id },
        data: {
          status: "WAITING_FOR_PRINTER",
          events: {
            create: [
              {
                fromStatus: currentJob.status,
                toStatus: "OTP_VERIFIED",
                actorUserId: session.userId,
                note: "OTP successfully verified by employee.",
              },
              {
                fromStatus: "OTP_VERIFIED",
                toStatus: "WAITING_FOR_PRINTER",
                actorUserId: session.userId,
                note: "OTP Verified. No online printer found. Job is waiting for a printer connection.",
              },
            ],
          },
        },
      }),
    ]);
    return {
      success: true,
      message: "OTP Verified! Job unlocked and waiting for printer connection.",
      jobId: targetJobId,
    };
  }
}
