import * as React from "react";
import { cn } from "@/lib/utils";

export const Input = React.forwardRef<
  HTMLInputElement,
  React.InputHTMLAttributes<HTMLInputElement>
>(({ className, ...props }, ref) => (
  <input
    ref={ref}
    className={cn(
      "focus-ring h-10 w-full rounded-xl border border-white/[0.08] bg-black/40 px-3.5 text-sm text-foreground placeholder:text-muted-foreground transition duration-150 focus:border-accent-cyan/50 focus:bg-black/60",
      className,
    )}
    {...props}
  />
));
Input.displayName = "Input";
