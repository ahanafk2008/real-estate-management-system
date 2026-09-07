"use client";

import { forwardRef } from "react";
import { cn } from "@/utils/format";
import {
  buttonVariants,
  type ButtonSize,
  type ButtonVariant,
} from "@/components/ui/button-styles";

export type { ButtonVariant, ButtonSize } from "@/components/ui/button-styles";

export interface ButtonProps
  extends React.ButtonHTMLAttributes<HTMLButtonElement> {
  variant?: ButtonVariant;
  size?: ButtonSize;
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
          buttonVariants(variant, size),
          className
        )}
        {...props}
      >
        {children}
      </button>
    );
  }
);
