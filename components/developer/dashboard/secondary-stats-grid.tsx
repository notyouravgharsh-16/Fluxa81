import { Users, Printer, HardDrive, AlertTriangle } from "lucide-react";

interface SecondaryStatsGridProps {
  users: number;
  printersCount: number;
  storageBytes: number;
  failedJobs: number;
}

export function SecondaryStatsGrid({
  users,
  printersCount,
  storageBytes,
  failedJobs,
}: SecondaryStatsGridProps) {
  const metrics = [
    { label: "Active Tenant Users", value: users, icon: Users, tone: "text-accent-cyan" },
    { label: "Printers Connected", value: printersCount, icon: Printer, tone: "text-accent-magenta" },
    { label: "Storage Used", value: `${(storageBytes / (1024 * 1024)).toFixed(2)} MB`, icon: HardDrive, tone: "text-info" },
    { label: "Failed Operations", value: failedJobs, icon: AlertTriangle, tone: failedJobs > 0 ? "text-danger" : "text-muted-foreground" },
  ];

  return (
    <div className="grid grid-cols-2 gap-3 md:grid-cols-4">
      {metrics.map((metric) => (
        <div key={metric.label} className="group rounded-xl border border-white/[0.06] bg-surface/50 p-3.5 sm:p-4 transition-all duration-200 hover:bg-surface-elevated/70 hover:border-white/[0.1]">
          <div className="mb-1.5 flex items-center justify-between">
            <span className="text-[9px] font-bold uppercase tracking-wider text-muted-foreground truncate">{metric.label}</span>
            <metric.icon className={`size-3.5 ${metric.tone} shrink-0 ml-1 opacity-80`} />
          </div>
          <p className="text-lg sm:text-xl font-bold font-mono tracking-tight text-foreground">{metric.value}</p>
        </div>
      ))}
    </div>
  );
}
