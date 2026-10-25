import { Badge } from "@/components/ui/badge";
import Link from "next/link";
import { ShieldCheck, ArrowRight } from "lucide-react";

interface ActivityFeedProps {
  recentAuditLogs: any[];
  recentPrintJobs: any[];
  totalJobs: number;
}

export function ActivityFeed({ recentAuditLogs, recentPrintJobs, totalJobs }: ActivityFeedProps) {
  return (
    <div className="space-y-5">
      <div className="grid gap-5 lg:grid-cols-2">
        {/* Recent Audit Feed */}
        <div className="rounded-2xl border border-white/[0.06] bg-surface/70 p-4 sm:p-5 shadow-2xl flex flex-col justify-between">
          <div className="flex items-center justify-between mb-4 pb-3 border-b border-white/[0.04]">
            <div>
              <h3 className="text-xs font-bold uppercase tracking-wider text-foreground">Audit Event Logs</h3>
              <p className="text-[10px] text-muted-foreground mt-0.5">Real-time tenant activity</p>
            </div>
            <Link 
              href="/developer/audit-logs" 
              className="inline-flex items-center gap-1 text-[10px] font-bold uppercase tracking-wider text-accent-cyan hover:underline"
            >
              View All <ArrowRight className="size-3" />
            </Link>
          </div>
          <div className="space-y-2.5 max-h-[300px] overflow-y-auto custom-scrollbar pr-1">
            {recentAuditLogs.length === 0 ? (
              <p className="text-xs text-muted-foreground py-4 text-center">No recent audit events.</p>
            ) : (
              recentAuditLogs.map((log) => (
                <div key={log.id} className="flex items-start justify-between border-b border-white/[0.03] pb-2.5 last:border-0 last:pb-0 gap-3">
                  <div className="min-w-0">
                    <p className="text-xs font-semibold text-foreground truncate tracking-tight">{log.action}</p>
                    <p className="text-[10px] text-muted-foreground mt-0.5 truncate">
                      {log.user?.email || "System"} · {log.organization?.name || "Platform"}
                    </p>
                  </div>
                  <div className="text-right shrink-0">
                    <Badge tone={log.severity === "CRITICAL" ? "danger" : log.severity === "WARNING" ? "warning" : "success"} className="text-[8px] py-0 px-2">
                      {log.severity}
                    </Badge>
                    <p className="text-[9px] font-mono text-muted-foreground mt-1">
                      {new Date(log.createdAt).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}
                    </p>
                  </div>
                </div>
              ))
            )}
          </div>
        </div>

        {/* Recent Print Jobs Stream */}
        <div className="rounded-2xl border border-white/[0.06] bg-surface/70 p-4 sm:p-5 shadow-2xl flex flex-col justify-between">
          <div className="flex items-center justify-between mb-4 pb-3 border-b border-white/[0.04]">
            <div>
              <h3 className="text-xs font-bold uppercase tracking-wider text-foreground">Global Print Streams</h3>
              <p className="text-[10px] text-muted-foreground mt-0.5">Live dispatcher queue</p>
            </div>
            <span className="text-[10px] font-mono font-bold text-muted-foreground">{totalJobs} Total Jobs</span>
          </div>
          <div className="space-y-2.5 max-h-[300px] overflow-y-auto custom-scrollbar pr-1">
            {recentPrintJobs.length === 0 ? (
              <p className="text-xs text-muted-foreground py-4 text-center">No print jobs in the stream.</p>
            ) : (
              recentPrintJobs.map((job) => (
                <div key={job.id} className="flex items-center justify-between border-b border-white/[0.03] pb-2.5 last:border-0 last:pb-0 gap-3">
                  <div className="min-w-0 flex-1">
                    <p className="truncate text-xs font-semibold text-foreground tracking-tight">{job.title}</p>
                    <p className="text-[10px] text-muted-foreground mt-0.5 truncate">
                      {job.customerUser?.name || "Customer"} · {job.organization?.name}
                    </p>
                  </div>
                  <div className="text-right shrink-0">
                    <span className="text-xs font-mono font-bold text-accent-cyan block">
                      ₹{Number(job.estimatedCost ?? 0).toLocaleString()}
                    </span>
                    <span className="inline-block rounded-md px-1.5 py-0.5 text-[8px] font-bold tracking-wider mt-0.5 bg-white/[0.04] text-muted-foreground">
                      {job.status}
                    </span>
                  </div>
                </div>
              ))
            )}
          </div>
        </div>
      </div>

      {/* Security Banner Info */}
      <div className="relative overflow-hidden rounded-2xl border border-accent-cyan/15 bg-surface/50 p-4 sm:p-5">
        <div className="flex items-start gap-3">
          <div className="size-8 rounded-lg bg-accent-cyan/10 border border-accent-cyan/20 flex items-center justify-center text-accent-cyan shrink-0 mt-0.5">
            <ShieldCheck className="size-4" />
          </div>
          <div>
            <h4 className="text-xs font-bold uppercase tracking-wider text-foreground">Multi-Tenant Isolation Protocol Active</h4>
            <p className="text-xs text-muted-foreground mt-1 leading-relaxed">
              All platform management transactions are audited with zero-trust cryptographically scoped tokens. Real-time logging continuously verifies tenant boundaries.
            </p>
          </div>
        </div>
      </div>
    </div>
  );
}
