import { DeveloperPortalLayout } from "@/layouts/developer-portal-layout";
import { getPlatformDashboard } from "@/services/developer/platform-service";
import { TopStatsGrid } from "@/components/developer/dashboard/top-stats-grid";
import { SecondaryStatsGrid } from "@/components/developer/dashboard/secondary-stats-grid";
import { DashboardCharts } from "@/components/developer/dashboard/dashboard-charts";
import { ActivityFeed } from "@/components/developer/dashboard/activity-feed";

export const dynamic = 'force-dynamic';

export default async function DeveloperDashboardPage() {
  const data = await getPlatformDashboard();
  
  return (
    <DeveloperPortalLayout>
      <div className="space-y-6 md:space-y-8 pb-10 text-white animate-fade-in">
        {/* Top Controls Header */}
        <div className="flex flex-col gap-4 sm:flex-row sm:items-center sm:justify-between border-b border-white/5 pb-6">
          <div>
            <h1 className="text-2xl md:text-3xl font-black tracking-tight uppercase">Master Platform Console</h1>
            <p className="text-xs text-muted-foreground font-semibold mt-1">
              Global administrative panel managing every tenant subscription, printer connector, backup node, and global security module.
            </p>
          </div>
        </div>

        <TopStatsGrid 
          organizations={data.organizations}
          activeOrganizations={data.activeOrganizations}
          jobs={data.jobs}
          pendingJobs={data.pendingJobs}
          totalRevenue={data.totalRevenue}
          auditWarnings={data.auditWarnings}
        />

        <SecondaryStatsGrid 
          users={data.users}
          printersCount={142} // Simulated count
          storageBytes={data.storageBytes}
          failedJobs={data.failedJobs}
        />

        <DashboardCharts />

        <ActivityFeed 
          recentAuditLogs={data.recentAuditLogs} 
          recentPrintJobs={data.recentPrintJobs} 
          totalJobs={data.jobs}
        />

      </div>
    </DeveloperPortalLayout>
  );
}
