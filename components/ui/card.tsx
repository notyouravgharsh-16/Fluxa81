import * as React from "react";
import { surfaceClass, type SurfaceVariant } from "@/lib/variants";
import { cn } from "@/lib/utils";

export interface CardProps extends React.HTMLAttributes<HTMLDivElement> {
  surface?: SurfaceVariant;
  interactive?: boolean;
}

export function Card({ className, surface = "glass", interactive = false, ...props }: CardProps) {
  return (
    <div
      className={surfaceClass(
        surface,
        cn(
          "rounded-2xl p-4 sm:p-6 transition duration-200",
          interactive && "hover:-translate-y-0.5 hover:border-accent-cyan/30 hover:shadow-cyan cursor-pointer",
          className,
        ),
      )}
      {...props}
    />
  );
}

export function CardHeader({ className, ...props }: React.HTMLAttributes<HTMLDivElement>) {
  return <div className={cn("mb-3 sm:mb-4 space-y-1", className)} {...props} />;
}

export function CardTitle({ className, ...props }: React.HTMLAttributes<HTMLHeadingElement>) {
  return <h3 className={cn("text-base sm:text-lg font-bold tracking-tight text-foreground", className)} {...props} />;
}

export function CardDescription({
  className,
  ...props
}: React.HTMLAttributes<HTMLParagraphElement>) {
  return <p className={cn("text-xs sm:text-sm leading-relaxed text-muted-foreground", className)} {...props} />;
}

export function CardContent({ className, ...props }: React.HTMLAttributes<HTMLDivElement>) {
  return <div className={cn("space-y-3 sm:space-y-4", className)} {...props} />;
}
