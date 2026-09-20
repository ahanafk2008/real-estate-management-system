import { cn } from "@/utils/format";

export function Card({
  className,
  children,
}: {
  className?: string;
  children: React.ReactNode;
}) {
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

export function CardHeader({
  title,
  description,
  actions,
  eyebrow,
}: {
  title: React.ReactNode;
  description?: React.ReactNode;
  actions?: React.ReactNode;
  eyebrow?: React.ReactNode;
}) {
  return (
    <div className="flex items-start justify-between gap-3 border-b border-edge-soft px-4 py-3 sm:px-5 sm:py-3.5">
      <div className="min-w-0">
        {eyebrow ? (
          <p className="mb-1 font-mono text-[10px] uppercase tracking-[1.3px] text-subtle">
            {eyebrow}
          </p>
        ) : null}
        <h2 className="break-words font-serif text-[16.5px] leading-tight text-foreground sm:truncate">
          {title}
        </h2>
        {description ? (
          <p className="mt-0.5 text-[12.5px] text-muted sm:truncate">{description}</p>
        ) : null}
      </div>
      {actions ? (
        <div className="flex shrink-0 items-center gap-2">{actions}</div>
      ) : null}
    </div>
  );
}

export { Stat } from "./stat";
