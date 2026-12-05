import { Money } from "@/components/ui/money";
import { StatusPill } from "@/components/ui/status-pill";
import { cn } from "@/utils/format";
import { formatDate } from "@/utils/format";
import type { BmrRow } from "@/lib/repositories/bmr.repository";
import { hasPendingSchedule, PENDING_SCHEDULE_LABEL } from "@/lib/bmr/schedule";
import type { LedgerRow } from "@/lib/repositories/ledger.repository";
import type { ProjectRow } from "@/lib/repositories/project.repository";

export interface BmrHeaderProps {
  bmr: BmrRow;
  ledger: LedgerRow;
  customerName: string;
  project: ProjectRow | null;
  bmrPropertyCount: number;
  className?: string;
}

function fileStampLabel(status: BmrRow["status"]): string {
  if (status === "ACTIVE") return "Active File";
  if (status === "CANCELLED") return "Cancelled File";
  if (status === "COMPLETED") return "Completed File";
  return "On Record";
}

export function BmrHeader({
  bmr,
  ledger,
  customerName,
  project,
  bmrPropertyCount,
  className,
}: BmrHeaderProps) {
  const stamp = fileStampLabel(bmr.status);
  const progress =
    (ledger.total_payable ?? 0) > 0
      ? Math.min(
          100,
          Math.round(((ledger.total_paid ?? 0) / (ledger.total_payable ?? 1)) * 100)
        )
      : 0;

  return (
    <div
      className={cn(
        "relative overflow-hidden rounded-[10px] border border-edge-soft bg-surface",
        className
      )}
    >
      <div className="grid grid-cols-1 gap-0 lg:grid-cols-[1fr_auto]">
        <div className="px-6 py-5 sm:px-7 sm:py-6">
          <div className="flex flex-wrap items-start gap-4">
            <FileStamp label={stamp} status={bmr.status} />
            <div className="min-w-0 flex-1">
              <p className="font-mono text-[10px] uppercase tracking-[1.3px] text-subtle">
                BMR · {project?.name ?? "—"}
              </p>
              <h1 className="mt-1 font-serif text-[26px] font-normal leading-tight text-foreground">
                <span className="font-mono text-[18px] text-muted">BMR {bmr.bmr_number}</span>
                <span className="ml-2">{customerName}</span>
              </h1>
              <div className="mt-2 flex flex-wrap items-center gap-x-3 gap-y-1 text-[12.5px] text-muted">
                <span>Opened {formatDate(bmr.generated_at)}</span>
                <span aria-hidden>·</span>
                <span>
                  {hasPendingSchedule(bmr)
                    ? PENDING_SCHEDULE_LABEL
                    : `${bmr.installment_count} installments`}
                </span>
                {bmrPropertyCount > 0 ? (
                  <>
                    <span aria-hidden>·</span>
                    <span>
                      {bmrPropertyCount} linked {bmrPropertyCount === 1 ? "plot" : "plots"}
                    </span>
                  </>
                ) : null}
                {bmr.cancelled_at ? (
                  <>
                    <span aria-hidden>·</span>
                    <span className="text-rose">Cancelled {formatDate(bmr.cancelled_at)}</span>
                  </>
                ) : null}
              </div>
              <div className="mt-3 flex items-center gap-2">
                <StatusPill status={bmr.status} />
              </div>
            </div>
          </div>
        </div>
        <div className="border-t border-edge-soft bg-surface-muted/50 px-6 py-5 sm:px-7 sm:py-6 lg:border-l lg:border-t-0">
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-3 lg:grid-cols-1 lg:gap-2">
            <Financial label="Contract value" value={<Money value={ledger.total_payable} className="text-[18px] font-medium" />} />
            <Financial
              label="Paid to date"
              value={<Money value={ledger.total_paid} tone="positive" className="text-[18px] font-medium" />}
            />
            <Financial
              label="Outstanding now"
              value={
                <Money
                  value={ledger.remaining}
                  tone={(ledger.remaining ?? 0) > 0 ? "brick" : "positive"}
                  className="text-[18px] font-medium"
                />
              }
            />
          </div>
          <div className="mt-3 hidden lg:block">
            <div className="flex items-center justify-between">
              <p className="font-mono text-[9.5px] uppercase tracking-[1.3px] text-subtle">
                Progress
              </p>
              <p className="font-mono text-[11px] text-muted">{progress}%</p>
            </div>
            <div className="mt-1.5 h-[7px] w-full overflow-hidden rounded-full bg-surface-muted">
              <div
                className="h-full rounded-full bg-accent-strong"
                style={{ width: `${progress}%` }}
              />
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}

function FileStamp({ label, status }: { label: string; status: BmrRow["status"] }) {
  const tone =
    status === "ACTIVE"
      ? "border-accent text-accent"
      : status === "CANCELLED"
        ? "border-rose text-rose"
        : "border-sold text-sold";
  return (
    <div
      className={cn(
        "flex h-[52px] w-[52px] shrink-0 items-center justify-center rounded-[6px] border border-dashed text-center font-serif text-[9px] uppercase leading-tight tracking-[0.6px]",
        tone
      )}
      style={{ transform: "rotate(-3deg)" }}
    >
      <span>{label}</span>
    </div>
  );
}

function Financial({ label, value }: { label: string; value: React.ReactNode }) {
  return (
    <div>
      <p className="font-mono text-[9.5px] uppercase tracking-[1.3px] text-subtle">{label}</p>
      <p className="mt-1">{value}</p>
    </div>
  );
}
