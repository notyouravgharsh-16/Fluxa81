import { cn } from "@/lib/utils";

export const surfaceVariants = {
  glass:
    "border border-white/[0.08] bg-surface/70 shadow-glass backdrop-blur-xl supports-[backdrop-filter]:bg-surface/50",
  elevated: "border border-white/[0.08] bg-surface-elevated/90 shadow-glass backdrop-blur-xl",
  subtle: "border border-white/[0.06] bg-white/[0.03] backdrop-blur-md",
} as const;

export type SurfaceVariant = keyof typeof surfaceVariants;

export function surfaceClass(variant: SurfaceVariant = "glass", className?: string) {
  return cn(surfaceVariants[variant], className);
}
