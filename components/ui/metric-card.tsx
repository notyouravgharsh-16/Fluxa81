import { Card, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { cn } from "@/lib/utils";

export function MetricCard({
  label,
  value,
  trend,
  tone = "cyan",
}: {
  label: string;
  value: string;
  trend?: string;
  tone?: "cyan" | "magenta" | "success" | "warning" | "danger" | "info";
}) {
  const valueTone = {
    cyan: "text-accent-cyan",
    magenta: "text-accent-magenta",
    success: "text-success",
    warning: "text-warning",
    danger: "text-danger",
    info: "text-info",
  }[tone];

  return (
    <Card className="p-4 sm:p-5">
      <CardHeader className="mb-1 space-y-1">
        <CardDescription className="text-[10px] font-bold uppercase tracking-wider text-muted-foreground">{label}</CardDescription>
        <CardTitle className={cn("text-2xl sm:text-3xl font-bold font-mono tracking-tight", valueTone)}>{value}</CardTitle>
      </CardHeader>
      {trend ? <p className="text-[10px] text-muted-foreground font-medium mt-1">{trend}</p> : null}
    </Card>
  );
}
