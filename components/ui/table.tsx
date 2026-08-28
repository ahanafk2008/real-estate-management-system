import { cn } from "@/utils/format";

export function Table({
  columns,
  children,
  className,
}: {
  columns: { key: string; label: React.ReactNode; className?: string; hide?: string; align?: "left" | "right" | "center" }[];
  children: React.ReactNode;
  className?: string;
}) {
  return (
    <div className="overflow-x-auto">
      <table className={cn("w-full border-collapse text-[12.9px]", className)}>
        <thead>
          <tr className="border-b border-edge-soft">
            {columns.map((c) => (
              <th
                key={c.key}
                className={cn(
                  "whitespace-nowrap px-3 py-2 text-left font-mono text-[10.5px] font-medium uppercase tracking-[0.6px] text-subtle",
                  c.align === "right" && "text-right",
                  c.align === "center" && "text-center",
                  c.className,
                  c.hide
                )}
              >
                {c.label}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>{children}</tbody>
      </table>
    </div>
  );
}

export function Tr({
  children,
  className,
  onClick,
}: {
  children: React.ReactNode;
  className?: string;
  onClick?: () => void;
}) {
  return (
    <tr
      onClick={onClick}
      className={cn(
        "border-b border-edge-soft/70 transition-colors last:border-b-0 hover:bg-surface-muted",
        onClick && "cursor-pointer",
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
  align = "left",
}: {
  children: React.ReactNode;
  className?: string;
  hide?: string;
  colSpan?: number;
  align?: "left" | "right" | "center";
}) {
  return (
    <td
      colSpan={colSpan}
      className={cn(
        "px-3 py-2.5 align-middle text-foreground",
        align === "right" && "text-right",
        align === "center" && "text-center",
        hide,
        className
      )}
    >
      {children}
    </td>
  );
}

export function Th({
  label,
  className,
  hide,
  align = "left",
}: {
  label: React.ReactNode;
  className?: string;
  hide?: string;
  align?: "left" | "right" | "center";
}) {
  return (
    <th
      className={cn(
        "whitespace-nowrap px-3 py-2 font-mono text-[10.5px] font-medium uppercase tracking-[0.6px] text-subtle",
        align === "right" && "text-right",
        align === "center" && "text-center",
        hide,
        className
      )}
    >
      {label}
    </th>
  );
}
