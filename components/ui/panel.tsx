import { cn } from "@/utils/format";

export interface PanelProps {
  className?: string;
  children?: React.ReactNode;
}

export function Panel({ className, children }: PanelProps) {
  return (
    <div
      className={cn(
        "rounded-[10px] border border-edge-soft bg-surface",
        className
      )}
    >
      {children}
    </div>
  );
}

export function PanelHeader({
  eyebrow,
  title,
  description,
  actions,
  className,
}: {
  eyebrow?: React.ReactNode;
  title: React.ReactNode;
  description?: React.ReactNode;
  actions?: React.ReactNode;
  className?: string;
}) {
  return (
    <div
      className={cn(
        "flex items-start justify-between gap-3 border-b border-edge-soft px-4 py-3 sm:px-5 sm:py-3.5",
        className
      )}
    >
      <div className="min-w-0">
        {eyebrow ? (
          <p className="mb-1 font-mono text-[10px] uppercase tracking-[1.3px] text-subtle">
            {eyebrow}
          </p>
        ) : null}
        <h2 className="truncate font-serif text-[16.5px] leading-tight text-foreground">
          {title}
        </h2>
        {description ? (
          <p className="mt-0.5 truncate text-[12.5px] text-muted">{description}</p>
        ) : null}
      </div>
      {actions ? (
        <div className="flex shrink-0 items-center gap-2">{actions}</div>
      ) : null}
    </div>
  );
}
