import { cn } from "@/utils/format";

export function Table({
  columns,
  children,
  className,
}: {
  columns: { key: string; label: React.ReactNode; className?: string; hide?: string }[];
  children: React.ReactNode;
  className?: string;
}) {
  return (
    <div className="overflow-x-auto">
      <table className={cn("w-full border-collapse text-sm", className)}>
        <thead>
          <tr className="border-b border-edge bg-surface-muted">
            {columns.map((c) => (
              <th
                key={c.key}
                className={cn(
                  "whitespace-nowrap px-3 py-2 text-left text-xs font-medium uppercase tracking-wide text-muted",
                  c.className,
                  c.hide
                )}
              >
                {c.label}
              </th>
            ))}
          </tr>
        </thead>
        <tbody className="divide-y divide-edge">{children}</tbody>
      </table>
    </div>
  );
}

export function Tr({
  children,
  className,
  onClick,
  action,
}: {
  children: React.ReactNode;
  className?: string;
  onClick?: () => void;
  action?: boolean;
}) {
  return (
    <tr
      onClick={onClick}
      className={cn(
        "transition-colors hover:bg-surface-muted",
        onClick && "cursor-pointer",
        action && "hover:bg-surface-muted",
        className
      )}
    >
      {children}
    </tr>
  );
}

export function Td({
  children,
  className,
  hide,
  colSpan,
}: {
  children: React.ReactNode;
  className?: string;
  hide?: string;
  colSpan?: number;
}) {
  return (
    <td
      colSpan={colSpan}
      className={cn("px-3 py-2.5 align-middle text-foreground", hide, className)}
    >
      {children}
    </td>
  );
}

export function Th({ label, className, hide }: { label: React.ReactNode; className?: string; hide?: string }) {
  return (
    <th className={cn("whitespace-nowrap px-3 py-2 text-left text-xs font-medium uppercase tracking-wide text-muted", hide, className)}>
      {label}
    </th>
  );
}
