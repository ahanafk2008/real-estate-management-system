import { Money } from "@/components/ui/money";
import { Card, CardHeader } from "@/components/ui/card";
import { cn } from "@/utils/format";
import type { LedgerRow } from "@/lib/repositories/ledger.repository";
import type { PropertyRow } from "@/lib/repositories/property.repository";
import type { BmrRefundSummary } from "@/lib/repositories/refund.repository";
import type { BmrPropertyRow } from "@/lib/repositories/bmr.repository";

export function BmrFinancialRail({
  ledger,
  property,
  refundSummary,
  link,
  projectName,
  className,
}: {
  ledger: LedgerRow;
  property: PropertyRow | null;
  refundSummary: BmrRefundSummary | null;
  link: BmrPropertyRow | null;
  projectName?: string;
  className?: string;
}) {
  return (
    <aside className={cn("space-y-4", className)}>
      <Card>
        <CardHeader eyebrow="Snapshot" title="Financial" />
        <dl className="px-4 sm:px-5">
          <RailRow
            label="Contract value"
            value={<Money value={ledger.total_payable} className="text-[13px] font-medium" />}
          />
          <RailRow
            label="Booking money"
            value={
              <div className="text-right">
                <Money
                  value={ledger.booking_money_paid}
                  tone="positive"
                  className="text-[13px] font-medium"
                />
                <span className="ml-1 font-mono text-[10.5px] text-subtle">
                  / <Money value={ledger.booking_money_payable} tone="muted" className="text-[10.5px]" />
                </span>
              </div>
            }
          />
          <RailRow
            label="Installments"
            value={
              <div className="text-right">
                <Money
                  value={ledger.installments_paid}
                  tone="positive"
                  className="text-[13px] font-medium"
                />
                <span className="ml-1 font-mono text-[10.5px] text-subtle">
                  / <Money value={ledger.installments_payable} tone="muted" className="text-[10.5px]" />
                </span>
              </div>
            }
          />
          <RailRow
            label="Dev charges"
            value={
              <div className="text-right">
                <Money
                  value={ledger.dev_charges_paid}
                  tone="positive"
                  className="text-[13px] font-medium"
                />
                <span className="ml-1 font-mono text-[10.5px] text-subtle">
                  / <Money value={ledger.dev_charges_payable} tone="muted" className="text-[10.5px]" />
                </span>
              </div>
            }
          />
          <RailRow
            label="Reg charges"
            value={
              <div className="text-right">
                <Money
                  value={ledger.reg_charges_paid}
                  tone="positive"
                  className="text-[13px] font-medium"
                />
                <span className="ml-1 font-mono text-[10.5px] text-subtle">
                  / <Money value={ledger.reg_charges_payable} tone="muted" className="text-[10.5px]" />
                </span>
              </div>
            }
          />
          <RailRow
            label="Outstanding"
            value={
              <Money
                value={ledger.remaining}
                tone={(ledger.remaining ?? 0) > 0 ? "brick" : "positive"}
                className="text-[13px] font-medium"
              />
            }
            last
          />
        </dl>
        {refundSummary && (refundSummary.refunded_amount ?? 0) > 0 ? (
          <p className="border-t border-edge-soft px-4 py-2.5 text-[11.5px] text-muted sm:px-5">
            Refunded <Money value={refundSummary.refunded_amount} className="text-[11.5px]" /> on this file.
          </p>
        ) : null}
      </Card>

      <Card>
        <CardHeader eyebrow="Inventory" title="Linked Property" />
        {property ? (
          <dl className="px-4 sm:px-5">
            <RailRow
              label="Plot"
              value={
                <span className="font-mono text-[13px] text-foreground">{property.plot_number}</span>
              }
            />
            <RailRow label="Project" value={<span className="text-[13px] text-foreground">{projectName ?? "—"}</span>} />
            <RailRow
              label="Size"
              value={
                <span className="text-[12.8px] text-muted">
                  {property.size != null
                    ? `${property.size}${property.size_unit ? ` ${property.size_unit}` : ""}`
                    : "—"}
                </span>
              }
              last
            />
          </dl>
        ) : (
          <p className="px-4 py-3 text-[12.5px] text-muted sm:px-5">No plot linked to this BMR.</p>
        )}
        {link ? (
          <p className="border-t border-edge-soft px-4 py-2.5 text-[11.5px] text-muted sm:px-5">
            {link.booking_money_amount === null ? (
              <>
                Booking money{" "}
                <Money value={link.booking_money_received} className="text-[11.5px]" tone="positive" />{" "}
                received of{" "}
                <Money
                  value={ledger.booking_money_account_amount ?? 0}
                  className="text-[11.5px]"
                  tone="muted"
                />{" "}
                account total (this plot is not allocated a separate amount).
              </>
            ) : (
              <>
                Booking money{" "}
                <Money value={link.booking_money_received} className="text-[11.5px]" tone="positive" />{" "}
                received of{" "}
                <Money value={link.booking_money_amount} className="text-[11.5px]" tone="muted" />.
              </>
            )}
          </p>
        ) : null}
      </Card>
    </aside>
  );
}

function RailRow({
  label,
  value,
  last,
}: {
  label: string;
  value: React.ReactNode;
  last?: boolean;
}) {
  return (
    <div
      className={cn(
        "flex items-center justify-between gap-3 py-2",
        !last && "border-b border-edge-soft"
      )}
    >
      <dt className="font-mono text-[10.5px] uppercase tracking-[0.6px] text-subtle">
        {label}
      </dt>
      <dd className="text-foreground">{value}</dd>
    </div>
  );
}
