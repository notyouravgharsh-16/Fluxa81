import * as React from "react";
import { cn } from "@/lib/utils";

type ButtonVariant = "primary" | "secondary" | "ghost" | "danger" | "success" | "outline";
type ButtonSize = "sm" | "md" | "lg" | "icon";

const variantClasses: Record<ButtonVariant, string> = {
  primary:
    "bg-accent-cyan text-black font-bold shadow-cyan hover:opacity-90 hover:shadow-cyan/80",
  secondary: "border border-white/[0.08] bg-white/[0.03] text-foreground hover:bg-white/[0.08] hover:border-white/[0.15]",
  outline: "border border-white/[0.15] bg-transparent text-foreground hover:bg-white/[0.05] hover:border-white/[0.25]",
  ghost: "text-muted-foreground hover:bg-white/[0.05] hover:text-foreground",
  danger: "bg-danger/10 text-danger border border-danger/20 hover:bg-danger/20",
  success: "bg-success/10 text-success border border-success/20 hover:bg-success/20",
};

const sizeClasses: Record<ButtonSize, string> = {
  sm: "h-9 px-3.5 text-xs rounded-xl",
  md: "h-11 px-5 text-sm rounded-xl",
  lg: "h-12 px-6 text-base rounded-xl",
  icon: "size-10 p-0 rounded-xl",
};

export interface ButtonProps extends React.ButtonHTMLAttributes<HTMLButtonElement> {
  variant?: ButtonVariant;
  size?: ButtonSize;
}

export const Button = React.forwardRef<HTMLButtonElement, ButtonProps>(
  ({ className, variant = "primary", size = "md", type = "button", ...props }, ref) => (
    <button
      ref={ref}
      type={type}
      className={cn(
        "focus-ring inline-flex items-center justify-center gap-2 font-semibold transition-all duration-150 active:scale-[0.98] disabled:pointer-events-none disabled:opacity-40 cursor-pointer select-none",
        variantClasses[variant],
        sizeClasses[size],
        className,
      )}
      {...props}
    />
  ),
);
Button.displayName = "Button";
