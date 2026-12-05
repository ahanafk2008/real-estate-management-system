import { cn } from "@/utils/format";

export function Spinner({ className }: { className?: string }) {
  return (
    <svg
      className={cn("h-4 w-4 animate-spin text-subtle", className)}
      viewBox="0 0 24 24"
      fill="none"
      aria-hidden
    >
      <circle className="opacity-25" cx="12" cy="12" r="10" stroke="currentColor" strokeWidth="4" />
      <path
        className="opacity-75"
        fill="currentColor"
        d="M4 12a8 8 0 018-8V0C5.373 0 0 5.373 0 12h4z"
      />
    </svg>
  );
}

export function LoadingState({ label = "Loading…" }: { label?: string }) {
  return (
    <div className="flex items-center justify-center gap-2 py-12 text-sm text-muted">
      <Spinner />
      {label}
    </div>
  );
}

export function EmptyState({
  title,
  description,
  action,
  variant = "default",
}: {
  title: string;
  description?: string;
  action?: React.ReactNode;
  variant?: "default" | "drawing-board";
}) {
  if (variant === "drawing-board") {
    return (
      <div className="relative flex flex-col items-center justify-center gap-3 overflow-hidden rounded-[10px] border border-dashed border-edge bg-surface px-6 py-14 text-center">
        <DrawingBoardBackdrop />
        <div className="relative flex h-[46px] w-[46px] items-center justify-center rounded-[7px] border border-dashed border-edge-strong text-muted">
          <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.5" className="h-5 w-5" aria-hidden>
            <path strokeLinecap="round" strokeLinejoin="round" d="M3.75 9.75h16.5m-16.5 0a2.25 2.25 0 01-2.25-2.25V6A2.25 2.25 0 014.5 3.75h15A2.25 2.25 0 0121.75 6v1.5a2.25 2.25 0 01-2.25 2.25m-16.5 0v6A2.25 2.25 0 005.25 18h13.5A2.25 2.25 0 0021 15.75v-6m-9 6.75h.008v.008H12v-.008zM12 15V9" />
          </svg>
        </div>
        <h3 className="relative font-serif text-[19px] text-foreground">{title}</h3>
        {description ? (
          <p className="relative max-w-md text-[12.8px] text-muted">{description}</p>
        ) : null}
        {action ? <div className="relative mt-1">{action}</div> : null}
      </div>
    );
  }

  return (
    <div className="flex flex-col items-center justify-center gap-1.5 px-6 py-10 text-center">
      <p className="text-[13px] font-medium text-foreground">{title}</p>
      {description ? <p className="max-w-sm w-full break-words text-[12.5px] text-muted">{description}</p> : null}
      {action ? <div className="mt-2">{action}</div> : null}
    </div>
  );
}

function DrawingBoardBackdrop() {
  return (
    <svg
      aria-hidden
      style={{ color: "var(--grid-line)" }}
      className="pointer-events-none absolute inset-0 h-full w-full opacity-50"
      preserveAspectRatio="xMidYMid slice"
    >
      <defs>
        <pattern id="m-grid" width="26" height="26" patternUnits="userSpaceOnUse">
          <path d="M 26 0 L 0 0 0 26" fill="none" stroke="currentColor" strokeWidth="0.5" />
        </pattern>
        <radialGradient id="m-mask" cx="50%" cy="50%" r="60%">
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

export function ErrorState({
  title = "Something went wrong",
  description,
  onRetry,
}: {
  title?: string;
  description?: string;
  onRetry?: () => void;
}) {
  return (
    <div className="flex flex-col items-center justify-center gap-1.5 px-6 py-12 text-center">
      <p className="text-sm font-medium text-danger">{title}</p>
      {description ? <p className="max-w-sm text-xs text-muted">{description}</p> : null}
      {onRetry ? (
        <button
          type="button"
          onClick={onRetry}
          className="mt-2 rounded-md border border-edge-strong px-3 py-1.5 text-sm font-medium text-muted hover:bg-surface-muted"
        >
          Retry
        </button>
      ) : null}
    </div>
  );
}
