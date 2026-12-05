import Link from "next/link";
import { PropertySketch } from "./property-sketch";
import { StatusPill } from "@/components/ui/status-pill";
import { Money } from "@/components/ui/money";
import { cn } from "@/utils/format";
import type { PropertyRow } from "@/lib/repositories/property.repository";

export interface PropertyCardProps {
  property: PropertyRow;
  projectName?: string;
  ownerLabel?: string;
  bmrNumber?: string;
  pricePlaceholder?: string;
  className?: string;
}

function formatSize(size: number | null, unit: string | null): string {
  if (size == null) return "—";
  return `${size} ${unit ?? ""}`.trim();
}

export function PropertyCard({
  property,
  projectName,
  ownerLabel,
  bmrNumber,
  pricePlaceholder,
  className,
}: PropertyCardProps) {
  return (
    <Link
      href={`/properties/${property.id}`}
      className={cn(
        "group flex flex-col overflow-hidden rounded-[10px] border border-edge-soft bg-surface transition-[transform,box-shadow,border-color] duration-150 ease-out hover:-translate-y-[3px] hover:border-edge",
        className
      )}
      style={{ transition: "transform 180ms cubic-bezier(.4,0,.2,1), box-shadow 180ms cubic-bezier(.4,0,.2,1), border-color 180ms cubic-bezier(.4,0,.2,1)" }}
    >
      <div className="border-b border-edge-soft bg-surface-muted px-3 py-2.5">
        <PropertySketch geometry={property.map_polygon} className="h-[88px] w-full text-accent" />
      </div>
      <div className="flex items-center justify-between gap-2 px-3.5 pt-2.5">
        <p className="min-w-0 break-words font-mono text-[10.5px] uppercase tracking-[0.6px] text-subtle">
          {projectName ?? "—"}
        </p>
        <StatusPill status={property.status} />
      </div>
      <div className="flex items-baseline justify-between gap-2 px-3.5 pt-1">
        <p className="min-w-0 break-all font-mono text-[12px] text-subtle">{property.plot_number}</p>
      </div>
      <div className="px-3.5 pt-1.5">
        <h3 className="truncate font-serif text-[18px] leading-tight text-foreground">
          Plot {property.plot_number}
        </h3>
      </div>
      <div className="mt-2 flex items-end justify-between gap-2 border-t border-edge-soft px-3.5 py-2.5">
        <div className="min-w-0">
          <p className="font-mono text-[9.5px] uppercase tracking-[1.3px] text-subtle">Size</p>
          <p className="break-words text-[12.8px] text-foreground">{formatSize(property.size, property.size_unit)}</p>
        </div>
        <div className="shrink-0 text-right">
          <p className="font-mono text-[9.5px] uppercase tracking-[1.3px] text-subtle">Price</p>
          <Money value={property.price} placeholder={pricePlaceholder} className="text-[15px] font-medium" />
        </div>
      </div>
      <div className="flex items-center justify-between gap-2 border-t border-edge-soft px-3.5 py-2">
        <p className="min-w-0 break-words text-[12.5px] text-muted">
          {ownerLabel ? (
            <>
              Owner: <span className="text-foreground">{ownerLabel}</span>
            </>
          ) : (
            <span className="text-subtle">Unallocated</span>
          )}
        </p>
        {bmrNumber != null ? (
          <span className="shrink-0 font-mono text-[11px] text-muted">BMR {bmrNumber}</span>
        ) : null}
      </div>
    </Link>
  );
}
