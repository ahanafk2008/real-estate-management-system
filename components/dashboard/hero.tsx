import { cn } from "@/utils/format";

export function HeroPanel({ className, children }: { className?: string; children: React.ReactNode }) {
  return (
    <div
      className={cn(
        "relative overflow-hidden rounded-[10px] border border-edge-soft bg-surface p-5 sm:p-8",
        className
      )}
    >
      <GridBackdrop />
      <div className="relative">{children}</div>
    </div>
  );
}

export function GridBackdrop({ className }: { className?: string }) {
  return (
    <svg
      aria-hidden
      style={{ color: "var(--grid-line)" }}
      className={cn(
        "pointer-events-none absolute inset-0 h-full w-full",
        className
      )}
      preserveAspectRatio="xMidYMid slice"
    >
      <defs>
        <pattern id="m-grid" width="26" height="26" patternUnits="userSpaceOnUse">
          <path d="M 26 0 L 0 0 0 26" fill="none" stroke="currentColor" strokeWidth="0.5" />
        </pattern>
        <radialGradient id="m-mask" cx="50%" cy="50%" r="55%">
          <stop offset="0%" stopColor="white" stopOpacity="1" />
          <stop offset="100%" stopColor="white" stopOpacity="0" />
        </radialGradient>
        <mask id="m-mask-rect">
          <rect width="100%" height="100%" fill="url(#m-mask)" />
        </mask>
      </defs>
      <rect width="100%" height="100%" fill="url(#m-grid)" mask="url(#m-mask-rect)" />
    </svg>
  );
}

export function HeroEyebrow({ children, className }: { children: React.ReactNode; className?: string }) {
  return (
    <p
      className={cn(
        "font-mono text-[10px] uppercase tracking-[1.3px] text-subtle",
        className
      )}
    >
      {children}
    </p>
  );
}

export function HeroFigure({
  value,
  caption,
  className,
}: {
  value: React.ReactNode;
  caption?: React.ReactNode;
  className?: string;
}) {
  return (
    <div className={cn("mt-3", className)}>
      <p
        className={cn(
          "font-serif font-normal leading-none tracking-[-0.01em] text-foreground",
          "text-[32px] min-[360px]:text-[40px] sm:text-[52px]"
        )}
      >
        {value}
      </p>
      {caption ? (
        <p className="mt-2 max-w-md text-[13px] text-muted">{caption}</p>
      ) : null}
    </div>
  );
}

export function HeroCounters({ children, className }: { children: React.ReactNode; className?: string }) {
  return (
    <div
      className={cn(
        "grid grid-cols-2 gap-px overflow-hidden rounded-[7px] border border-edge-soft bg-edge-soft min-[420px]:grid-cols-3",
        className
      )}
    >
      {children}
    </div>
  );
}

export function HeroCounter({
  label,
  value,
  className,
}: {
  label: string;
  value: React.ReactNode;
  className?: string;
}) {
  return (
    <div className={cn("bg-surface px-3 py-2.5", className)}>
      <p className="font-mono text-[9.5px] uppercase tracking-[1.3px] text-subtle">
        {label}
      </p>
      <p className="mt-1 font-mono text-[16px] font-medium tabular-nums text-foreground">
        {value}
      </p>
    </div>
  );
}
