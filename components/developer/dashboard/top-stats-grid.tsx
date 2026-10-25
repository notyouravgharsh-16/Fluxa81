import { Building2, Printer, IndianRupee, Activity } from "lucide-react";

interface TopStatsGridProps {
  organizations: number;
  activeOrganizations: number;
  jobs: number;
  pendingJobs: number;
  totalRevenue: number;
  auditWarnings: number;
}

export function TopStatsGrid({
  organizations,
  activeOrganizations,
  jobs,
  pendingJobs,
  totalRevenue,
  auditWarnings,
}: TopStatsGridProps) {
  return (
    <div className="grid gap-3.5 sm:grid-cols-2 lg:grid-cols-4">
      {/* Organizations */}
      <div className="group relative overflow-hidden rounded-2xl border border-white/[0.06] bg-surface/70 p-4 sm:p-5 transition-all duration-200 hover:border-accent-cyan/30 hover:bg-surface-elevated/80">
        <div className="flex items-center justify-between">
          <div>
            <p className="text-[10px] font-bold uppercase tracking-[0.15em] text-muted-foreground">Total Organizations</p>
            <h3 className="text-2xl sm:text-3xl font-black text-foreground tracking-tight mt-1 font-mono">{organizations}</h3>
            <div className="flex items-center gap-1.5 mt-2">
              <span className="size-1.5 rounded-full bg-success animate-pulse" />
              <span className="text-[10px] text-muted-foreground font-semibold">{activeOrganizations} Active Tenants</span>
            </div>
          </div>
          <div className="flex size-10 items-center justify-center rounded-xl border border-white/[0.08] bg-white/[0.03] text-accent-cyan group-hover:border-accent-cyan/30 transition-colors">
            <Building2 className="size-5" />
          </div>
        </div>
      </div>

      {/* Global Print Volume */}
      <div className="group relative overflow-hidden rounded-2xl border border-white/[0.06] bg-surface/70 p-4 sm:p-5 transition-all duration-200 hover:border-accent-magenta/30 hover:bg-surface-elevated/80">
        <div className="flex items-center justify-between">
          <div>
            <p className="text-[10px] font-bold uppercase tracking-[0.15em] text-muted-foreground">Global Print Volume</p>
            <h3 className="text-2xl sm:text-3xl font-black text-foreground tracking-tight mt-1 font-mono">{jobs}</h3>
            <div className="flex items-center gap-1.5 mt-2">
              <span className="size-1.5 rounded-full bg-accent-magenta" />
              <span className="text-[10px] text-muted-foreground font-semibold">{pendingJobs} In Queue</span>
            </div>
          </div>
          <div className="flex size-10 items-center justify-center rounded-xl border border-white/[0.08] bg-white/[0.03] text-accent-magenta group-hover:border-accent-magenta/30 transition-colors">
            <Printer className="size-5" />
          </div>
        </div>
      </div>

      {/* Total Revenue */}
      <div className="group relative overflow-hidden rounded-2xl border border-white/[0.06] bg-surface/70 p-4 sm:p-5 transition-all duration-200 hover:border-accent-cyan/30 hover:bg-surface-elevated/80">
        <div className="flex items-center justify-between">
          <div>
            <p className="text-[10px] font-bold uppercase tracking-[0.15em] text-muted-foreground">Total Revenue</p>
            <h3 className="text-2xl sm:text-3xl font-black text-accent-cyan tracking-tight mt-1 font-mono flex items-center">
              <span className="mr-0.5 text-lg font-sans">₹</span>{totalRevenue.toLocaleString()}
            </h3>
            <div className="flex items-center gap-1.5 mt-2">
              <span className="size-1.5 rounded-full bg-accent-cyan" />
              <span className="text-[10px] text-muted-foreground font-semibold">100% platform-integrated</span>
            </div>
          </div>
          <div className="flex size-10 items-center justify-center rounded-xl border border-white/[0.08] bg-white/[0.03] text-accent-cyan group-hover:border-accent-cyan/30 transition-colors">
            <IndianRupee className="size-5" />
          </div>
        </div>
      </div>

      {/* System Health */}
      <div className="group relative overflow-hidden rounded-2xl border border-white/[0.06] bg-surface/70 p-4 sm:p-5 transition-all duration-200 hover:border-success/30 hover:bg-surface-elevated/80">
        <div className="flex items-center justify-between">
          <div>
            <p className="text-[10px] font-bold uppercase tracking-[0.15em] text-muted-foreground">System Health</p>
            <h3 className="text-2xl sm:text-3xl font-black text-success tracking-tight mt-1 font-mono">99.98%</h3>
            <div className="flex items-center gap-1.5 mt-2">
              <span className="size-1.5 rounded-full bg-warning" />
              <span className="text-[10px] text-muted-foreground font-semibold">{auditWarnings} System Audits</span>
            </div>
          </div>
          <div className="flex size-10 items-center justify-center rounded-xl border border-white/[0.08] bg-white/[0.03] text-success group-hover:border-success/30 transition-colors">
            <Activity className="size-5" />
          </div>
        </div>
      </div>
    </div>
  );
}
