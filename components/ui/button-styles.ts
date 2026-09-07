import { cn } from "@/utils/format";

export type ButtonVariant = "primary" | "secondary" | "ghost" | "icon" | "danger";
export type ButtonSize = "sm" | "md";

export const BUTTON_BASE_CLASSES =
  "inline-flex shrink-0 items-center justify-center gap-1.5 rounded-[4px] font-medium leading-none focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent disabled:pointer-events-none disabled:opacity-50 btn-transition";

export const BUTTON_VARIANTS: Record<ButtonVariant, string> = {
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

export const BUTTON_SIZES: Record<ButtonSize, string> = {
  sm: "h-8 px-3.5 text-[12.8px] rounded-[4px]",
  md: "h-9 px-3.5 text-[12.8px] rounded-[4px]",
};

/**
 * Class string for a Button in the given variant/size.
 * Plain (non-client) module so server components can style links
 * with the exact same classes the <Button /> component renders.
 */
export function buttonVariants(
  variant: ButtonVariant = "primary",
  size: ButtonSize = "md"
): string {
  return cn(BUTTON_BASE_CLASSES, BUTTON_VARIANTS[variant], BUTTON_SIZES[size]);
}