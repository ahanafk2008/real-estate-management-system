"use client";

import { forwardRef } from "react";
import { cn } from "@/utils/format";

type Variant = "primary" | "secondary" | "ghost" | "icon" | "danger";
type Size = "sm" | "md";

const VARIANTS: Record<Variant, string> = {
  primary:
    "bg-accent-strong text-accent-foreground hover:opacity-90 border border-transparent btn-transition",
  secondary:
    "bg-surface text-foreground border border-edge hover:bg-surface-muted btn-transition",
  ghost:
    "bg-transparent text-muted hover:text-foreground hover:bg-surface-muted border border-edge btn-transition",
  icon:
    "bg-transparent text-muted hover:text-foreground hover:bg-surface-muted border border-edge btn-transition",
  danger:
    "bg-brick text-danger-foreground hover:opacity-90 border border-transparent btn-transition",
};

const SIZES: Record<Size, string> = {
  sm: "h-8 px-3.5 text-[12.8px] rounded-[4px]",
  md: "h-9 px-3.5 text-[12.8px] rounded-[4px]",
};

export interface ButtonProps
  extends React.ButtonHTMLAttributes<HTMLButtonElement> {
  variant?: Variant;
  size?: Size;
}

export const Button = forwardRef<HTMLButtonElement, ButtonProps>(
  function Button(
    { className, variant = "primary", size = "md", type = "button", children, ...props },
    ref
  ) {
    if (variant === "icon") {
      return (
        <button
          ref={ref}
          type={type}
          className={cn(
            "inline-flex shrink-0 items-center justify-center rounded-[4px] border border-edge bg-transparent p-2 font-medium text-muted transition-colors hover:bg-surface-muted hover:text-foreground focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent disabled:pointer-events-none disabled:opacity-50 btn-transition",
            className
          )}
          {...props}
        >
          {children}
        </button>
      );
    }
    return (
      <button
        ref={ref}
        type={type}
        className={cn(
          "inline-flex shrink-0 items-center justify-center gap-1.5 rounded-[4px] font-medium leading-none focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent disabled:pointer-events-none disabled:opacity-50 btn-transition",
          VARIANTS[variant],
          SIZES[size],
          className
        )}
        {...props}
      >
        {children}
      </button>
    );
  }
);
