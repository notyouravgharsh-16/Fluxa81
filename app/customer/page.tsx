export const dynamic = "force-dynamic";
import { CustomerPortalLayout } from "@/layouts/customer-portal-layout";
import { getCustomerDashboard } from "@/services/print-jobs/print-job-service";
import { getCurrentSession } from "@/services/auth/session";
import { CustomerDashboardClient } from "@/components/customer/customer-dashboard-client";
import { prisma } from "@/database/client";

export default async function CustomerDashboardPage() {
  const sessionData = await getCurrentSession();
  const user = sessionData?.user;
  const userEmail = user?.email || null;

  // Retrieve active organizations for the shop selector
  const organizations = await prisma.organization.findMany({
    where: {
      status: "ACTIVE",
      deletedAt: null,
    },
    select: {
      id: true,
      name: true,
      OrganizationSettings: {
        select: {
          supportPhone: true,
          supportEmail: true,
          currency: true,
          bwPrice: true,
          colorPrice: true,
          latitude: true,
          longitude: true,
          locationAccuracy: true,
          locationSource: true,
          locationVerifiedAt: true,
          metadata: true
        }
      }
    }
  });

  // If user is logged in, fetch their actual jobs and notifications
  let userJobs: any[] = [];
  let userNotifications: any[] = [];
  let activeJobsCount = 0;
  let completedJobsCount = 0;
  let historyJobsCount = 0;

  if (user?.id) {
    userJobs = await prisma.printJob.findMany({
      where: {
        customerUserId: user.id,
      },
      orderBy: { createdAt: "desc" },
      include: {
        files: true,
        organization: {
          select: {
            id: true,
            name: true,
          },
        },
      },
    });

    userJobs.forEach((job) => {
      const s = job.status.toUpperCase();
      if (["COLLECTED", "COMPLETED"].includes(s)) {
        completedJobsCount++;
      } else if (["CANCELLED", "FAILED"].includes(s)) {
        historyJobsCount++;
      } else {
        activeJobsCount++;
      }
    });

    userNotifications = await prisma.customerNotification.findMany({
      where: {
        userId: user.id,
      },
      orderBy: { createdAt: "desc" },
      take: 20,
    });
  }

  const processedJobs = userJobs.map((job: any) => ({
    id: job.id,
    organizationId: job.organizationId,
    title: job.title,
    status: job.status.replaceAll("_", " "),
    copies: job.copies,
    color: job.color,
    duplex: job.duplex,
    paperSize: job.paperSize,
    orientation: job.orientation,
    pageRange: job.pageRange,
    specialInstructions: job.specialInstructions,
    files: job.files || [],
    estimatedCost: Number(job.estimatedCost || 0),
    createdAt: job.createdAt.toISOString(),
    otpCode: job.otpCode || undefined,
    shopName: job.organization?.name || "Unknown Shop",
  }));

  const mappedOrganizations = organizations.map(org => ({
    id: org.id,
    name: org.name,
    supportPhone: org.OrganizationSettings?.supportPhone || null,
    OrganizationSettings: org.OrganizationSettings ? {
      ...org.OrganizationSettings,
      bwPrice: Number(org.OrganizationSettings.bwPrice),
      colorPrice: Number(org.OrganizationSettings.colorPrice),
      latitude: org.OrganizationSettings.latitude ? Number(org.OrganizationSettings.latitude) : null,
      longitude: org.OrganizationSettings.longitude ? Number(org.OrganizationSettings.longitude) : null,
      locationVerifiedAt: org.OrganizationSettings.locationVerifiedAt ? org.OrganizationSettings.locationVerifiedAt.toISOString() : null,
    } : null
  }));

  const processedNotifications = userNotifications.map((notif: any) => ({
    id: notif.id,
    organizationId: notif.organizationId,
    title: notif.title,
    message: notif.message,
    status: notif.status,
    createdAt: notif.createdAt.toISOString(),
  }));

  const initialOrgSettings = organizations?.[0]?.OrganizationSettings ? {
    ...organizations[0].OrganizationSettings,
    bwPrice: Number(organizations[0].OrganizationSettings.bwPrice),
    colorPrice: Number(organizations[0].OrganizationSettings.colorPrice),
    latitude: organizations[0].OrganizationSettings.latitude ? Number(organizations[0].OrganizationSettings.latitude) : null,
    longitude: organizations[0].OrganizationSettings.longitude ? Number(organizations[0].OrganizationSettings.longitude) : null,
  } : null;

  return (
    <CustomerPortalLayout userEmail={userEmail || undefined}>
      <div className="animate-fade-in">
        <CustomerDashboardClient
          initialJobs={processedJobs}
          userEmail={userEmail}
          activeCount={activeJobsCount}
          completedCount={completedJobsCount}
          historyCount={historyJobsCount}
          whatsappNumber={null}
          orgSettings={initialOrgSettings}

          organizationName={organizations?.[0]?.name || "Select a Shop"}
          organizations={mappedOrganizations}
          initialNotifications={processedNotifications}
        />
      </div>
    </CustomerPortalLayout>
  );
}
