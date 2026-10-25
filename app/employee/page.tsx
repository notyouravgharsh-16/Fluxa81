export const dynamic = "force-dynamic";
import { EmployeePortalLayout } from "@/layouts/employee-portal-layout";
import { listPrintQueue } from "@/services/print-queue/queue-service";
import { EmployeeDashboardClient } from "@/components/employee/employee-dashboard-client";
import { AlertCircle } from "lucide-react";
import { serializeData } from "@/lib/serialization";
import { prisma } from "@/database/client";
import { requireQueueAccess } from "@/services/employee/employee-service";
import { getOrganizationPricing } from "@/services/pricing/pricing-service";

export default async function EmployeeDashboardPage() {
  try {
    const queueContext = await requireQueueAccess();
    const { user, membership, organization } = queueContext;
    const liveSince = new Date(Date.now() - 60_000);

    // Fetch independent queue, printer data and pricing concurrently
    const [data, printers, pricing, completedJobsForMetrics, recentEvents] = await Promise.all([
      listPrintQueue(
        {
          page: 1,
          pageSize: 20,
          status: "all",
          priority: "all",
          assigned: "all",
          sort: "createdAt",
          direction: "desc",
        },
        queueContext,
      ),
      prisma.printer.findMany({
        where: {
          organizationId: organization.id,
          deletedAt: null,
        },
        include: { connector: true },
        orderBy: [{ status: "asc" }, { isDefault: "desc" }, { name: "asc" }],
      }),
      getOrganizationPricing(organization.id),
      prisma.printJob.findMany({
        where: {
          organizationId: organization.id,
          status: { in: ["COMPLETED", "PRINT_COMPLETED", "RELEASED"] },
        },
        select: {
          estimatedCost: true,
          pageCount: true,
          completedAt: true,
          createdAt: true,
        },
      }),
      prisma.printJobEvent.findMany({
        where: {
          printJob: { organizationId: organization.id },
        },
        orderBy: {
          createdAt: "desc",
        },
        take: 10,
        include: {
          printJob: {
            select: {
              title: true,
              id: true,
              otpCode: true,
            },
          },
          actorUser: {
            select: {
              name: true,
              email: true,
            },
          },
        },
      }),
    ]);

    // Today's boundaries (using server time zone)
    const startOfToday = new Date();
    startOfToday.setHours(0, 0, 0, 0);

    // This week's boundaries
    const startOfWeek = new Date();
    const dayOfWeek = startOfWeek.getDay();
    const diff = startOfWeek.getDate() - dayOfWeek + (dayOfWeek === 0 ? -6 : 1);
    startOfWeek.setDate(diff);
    startOfWeek.setHours(0, 0, 0, 0);

    // This month's boundaries
    const startOfMonth = new Date();
    startOfMonth.setDate(1);
    startOfMonth.setHours(0, 0, 0, 0);

    let revenueToday = 0;
    let revenueThisWeek = 0;
    let revenueThisMonth = 0;
    let totalPagesPrinted = 0;

    for (const j of completedJobsForMetrics) {
      const cost = j.estimatedCost ? Number(j.estimatedCost) : 0;
      const pages = j.pageCount || 0;
      totalPagesPrinted += pages;

      const compDate = j.completedAt || j.createdAt;
      if (compDate >= startOfToday) {
        revenueToday += cost;
      }
      if (compDate >= startOfWeek) {
        revenueThisWeek += cost;
      }
      if (compDate >= startOfMonth) {
        revenueThisMonth += cost;
      }
    }

    const serializedJobs = serializeData(data.jobs);
    const serializedPrinters = serializeData(printers);
    const serializedEvents = serializeData(recentEvents);

    const analytics = {
      revenueToday,
      revenueThisWeek,
      revenueThisMonth,
      totalPagesPrinted,
      recentActivity: serializedEvents,
    };

    return (
      <EmployeePortalLayout profile={{ user: { name: user.name, email: user.email }, organization: { name: organization.name }, role: { name: membership.role.name } }}>
        <EmployeeDashboardClient
          initialJobs={serializedJobs}
          initialPrinters={serializedPrinters}
          pricing={pricing}
          analytics={analytics}
        />
      </EmployeePortalLayout>
    );
  } catch (error: any) {
    console.error("CRITICAL_FAILURE: Employee dashboard failed to load. Root cause analysis:", {
      message: error.message,
      stack: error.stack,
      digest: error.digest,
      cause: error.cause,
    });

    if (error?.digest?.startsWith("NEXT_REDIRECT")) {
      throw error;
    }

    return (
      <EmployeePortalLayout>
        <div className="flex flex-col items-center justify-center py-32 space-y-4">
          <div className="size-16 rounded-full bg-red-500/10 flex items-center justify-center">
            <AlertCircle className="size-8 text-red-500" />
          </div>
          <h2 className="text-xl font-bold">Failed to load queue</h2>
          <p className="text-sm text-muted-foreground">
            An error occurred while connecting to the queue service.
          </p>
        </div>
      </EmployeePortalLayout>
    );
  }
}
