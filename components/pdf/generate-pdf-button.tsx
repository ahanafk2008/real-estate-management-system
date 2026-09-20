"use client";

import { useState } from "react";
import { bmrPdfAction, propertyPdfAction, paymentReceiptPdfAction, settlementPdfAction, refundReceiptPdfAction } from "@/app/actions/pdf";
import {
  BMR_PDF_SECTIONS,
  PROPERTY_PDF_SECTIONS,
  PAYMENT_RECEIPT_PDF_SECTIONS,
  SETTLEMENT_PDF_SECTIONS,
  REFUND_RECEIPT_PDF_SECTIONS,
  type BmrPdfSection,
  type PropertyPdfSection,
  type PaymentReceiptPdfSection,
  type SettlementPdfSection,
  type RefundReceiptPdfSection,
  type PdfResult,
} from "@/lib/services/pdf/sections";
import { CenteredDialog } from "@/components/ui/dialog";
import { Button } from "@/components/ui/button";
import { Spinner } from "@/components/ui/feedback";
import { ActionError } from "@/components/ui/input";

const SHARE_UNSUPPORTED_MESSAGE =
  "File sharing isn't supported in this browser. Download the PDF and share it manually.";
const SHARE_FAILED_MESSAGE =
  "The PDF couldn't be shared. Download it and share it manually.";

type PdfActionResult =
  | { ok: true; data: PdfResult }
  | { ok: false; error: { message: string } };

type PdfActionKind = "download" | "share";

type ShareOutcome = "shared" | "cancelled" | "unsupported" | "failed";

function downloadPdf(filename: string, base64: string): void {
  const bytes = Uint8Array.from(atob(base64), (c) => c.charCodeAt(0));
  const url = URL.createObjectURL(new Blob([bytes], { type: "application/pdf" }));
  const a = document.createElement("a");
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  window.setTimeout(() => URL.revokeObjectURL(url), 10000);
}

function base64ToPdfFile(base64: string, filename: string): File {
  const bytes = Uint8Array.from(atob(base64), (c) => c.charCodeAt(0));
  return new File([bytes], filename, { type: "application/pdf" });
}

function sharePayload(filename: string): { title: string; text: string } {
  const name = filename.replace(/\.pdf$/i, "");
  return { title: name, text: `${name} report` };
}

async function sharePdfFile(file: File, title: string, text: string): Promise<ShareOutcome> {
  if (typeof navigator === "undefined" || typeof navigator.share !== "function") {
    return "unsupported";
  }
  const nav = navigator as Navigator & { canShare?: (data: { files: File[] }) => boolean };
  if (typeof nav.canShare === "function" && !nav.canShare({ files: [file] })) {
    return "unsupported";
  }
  try {
    await navigator.share({ files: [file], title, text });
    return "shared";
  } catch (error) {
    if (
      error &&
      typeof error === "object" &&
      "name" in error &&
      (error as { name?: string }).name === "AbortError"
    ) {
      return "cancelled";
    }
    return "failed";
  }
}

function SectionPicker({
  options,
  selected,
  onToggle,
}: {
  options: readonly { key: string; label: string }[];
  selected: Set<string>;
  onToggle: (key: string) => void;
}) {
  return (
    <div className="space-y-1.5">
      {options.map((s) => (
        <label key={s.key} className="flex min-h-11 cursor-pointer items-center gap-2.5 rounded-md px-2 py-1.5 text-sm text-foreground hover:bg-surface-muted sm:min-h-0">
          <input
            type="checkbox"
            checked={selected.has(s.key)}
            onChange={() => onToggle(s.key)}
            className="h-4 w-4 accent-accent"
          />
          {s.label}
        </label>
      ))}
    </div>
  );
}

function SectionStatus({ count, total }: { count: number; total: number }) {
  if (count === 0) {
    return (
      <p role="alert" className="text-xs font-medium text-danger">
        No section selected. Select at least one section to generate the PDF.
      </p>
    );
  }
  return (
    <p className="text-xs text-muted">
      {count} of {total} {count === 1 ? "section" : "sections"} will be included in the PDF.
    </p>
  );
}

function PdfSheet({
  label,
  title,
  options,
  initialSelected,
  generatePdf,
}: {
  label: string;
  title: string;
  options: readonly { key: string; label: string }[];
  initialSelected: readonly string[];
  generatePdf: (sections: string[]) => Promise<PdfActionResult>;
}) {
  const [open, setOpen] = useState(false);
  const [pending, setPending] = useState<PdfActionKind | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [generated, setGenerated] = useState<PdfResult | null>(null);
  const [selected, setSelected] = useState<Set<string>>(() => new Set(initialSelected));

  const toggle = (key: string) =>
    setSelected((prev) => {
      const next = new Set(prev);
      if (next.has(key)) next.delete(key);
      else next.add(key);
      return next;
    });

  const close = () => {
    if (!pending) setOpen(false);
  };

  const openSheet = () => {
    setError(null);
    setNotice(null);
    setGenerated(null);
    setOpen(true);
  };

  const run = async (kind: PdfActionKind) => {
    if (pending !== null || selected.size === 0) return;
    setPending(kind);
    setError(null);
    setNotice(null);
    let result: PdfActionResult;
    try {
      result = await generatePdf([...selected]);
    } catch (err) {
      setPending(null);
      setError(
        err instanceof Error && err.message
          ? err.message
          : "Something went wrong. Please try again."
      );
      return;
    }
    setPending(null);
    if (!result.ok) {
      setError(result.error.message);
      return;
    }
    setGenerated(result.data);
    if (kind === "download") {
      setOpen(false);
      downloadPdf(result.data.filename, result.data.base64);
      return;
    }
    const { title: shareTitle, text } = sharePayload(result.data.filename);
    const outcome = await sharePdfFile(
      base64ToPdfFile(result.data.base64, result.data.filename),
      shareTitle,
      text
    );
    if (outcome === "shared") {
      setOpen(false);
      return;
    }
    if (outcome === "cancelled") return;
    setNotice(outcome === "unsupported" ? SHARE_UNSUPPORTED_MESSAGE : SHARE_FAILED_MESSAGE);
  };

  return (
    <>
      <Button size="sm" variant="secondary" onClick={openSheet}>
        {label}
      </Button>
      <CenteredDialog
        open={open}
        onClose={close}
        title={title}
        maxWidth="max-w-2xl"
        footerClassName="flex-col sm:flex-row"
        footer={
          <>
            <Button
              variant="secondary"
              onClick={close}
              disabled={pending !== null}
              className="min-h-11 w-full sm:min-h-0 sm:w-auto"
            >
              Cancel
            </Button>
            <Button
              variant="secondary"
              onClick={() => run("share")}
              disabled={pending !== null || selected.size === 0}
              aria-busy={pending === "share"}
              className="min-h-11 w-full sm:min-h-0 sm:w-auto"
            >
              {pending === "share" ? (
                <>
                  <Spinner />
                  Sharing…
                </>
              ) : (
                "Share PDF"
              )}
            </Button>
            <Button
              onClick={() => run("download")}
              disabled={pending !== null || selected.size === 0}
              aria-busy={pending === "download"}
              className="min-h-11 w-full sm:min-h-0 sm:w-auto"
            >
              {pending === "download" ? (
                <>
                  <Spinner />
                  Generating PDF…
                </>
              ) : (
                `Generate (${selected.size})`
              )}
            </Button>
          </>
        }
      >
        <div className="space-y-3">
          <p className="text-sm text-muted">
            Select the sections to include. The PDF is generated from current database values.
          </p>
          <SectionPicker options={options} selected={selected} onToggle={toggle} />
          <SectionStatus count={selected.size} total={options.length} />
          {notice ? (
            <div className="rounded-md border border-edge bg-surface-muted px-3 py-2 text-sm">
              <p className="text-muted">{notice}</p>
              {generated ? (
                <Button
                  size="sm"
                  variant="secondary"
                  className="mt-2"
                  onClick={() => downloadPdf(generated.filename, generated.base64)}
                >
                  Download PDF
                </Button>
              ) : null}
            </div>
          ) : null}
          <ActionError error={error} />
        </div>
      </CenteredDialog>
    </>
  );
}

export function GenerateBmrPdfButton({ bmrId }: { bmrId: string }) {
  return (
    <PdfSheet
      label="Generate PDF"
      title="Generate BMR PDF"
      options={BMR_PDF_SECTIONS}
      initialSelected={BMR_PDF_SECTIONS.filter((s) => s.key !== "documents").map((s) => s.key)}
      generatePdf={(sections) =>
        bmrPdfAction({ bmrId, sections: sections as BmrPdfSection[] })
      }
    />
  );
}

export function GeneratePropertyPdfButton({ propertyId }: { propertyId: string }) {
  return (
    <PdfSheet
      label="Generate PDF"
      title="Generate property PDF"
      options={PROPERTY_PDF_SECTIONS}
      initialSelected={PROPERTY_PDF_SECTIONS.map((s) => s.key)}
      generatePdf={(sections) =>
        propertyPdfAction({ propertyId, sections: sections as PropertyPdfSection[] })
      }
    />
  );
}

export function GeneratePaymentReceiptButton({ paymentId }: { paymentId: string }) {
  return (
    <PdfSheet
      label="Generate Receipt"
      title="Generate Payment Receipt"
      options={PAYMENT_RECEIPT_PDF_SECTIONS}
      initialSelected={PAYMENT_RECEIPT_PDF_SECTIONS.map((s) => s.key)}
      generatePdf={(sections) =>
        paymentReceiptPdfAction({ paymentId, sections: sections as PaymentReceiptPdfSection[] })
      }
    />
  );
}

export function GenerateSettlementPdfButton({ settlementPaymentId }: { settlementPaymentId: string }) {
  return (
    <PdfSheet
      label="Generate Settlement PDF"
      title="Generate Settlement Statement"
      options={SETTLEMENT_PDF_SECTIONS}
      initialSelected={SETTLEMENT_PDF_SECTIONS.map((s) => s.key)}
      generatePdf={(sections) =>
        settlementPdfAction({ settlementPaymentId, sections: sections as SettlementPdfSection[] })
      }
    />
  );
}

export function GenerateRefundReceiptButton({ refundId }: { refundId: string }) {
  return (
    <PdfSheet
      label="Generate Refund Receipt"
      title="Generate Refund Receipt"
      options={REFUND_RECEIPT_PDF_SECTIONS}
      initialSelected={REFUND_RECEIPT_PDF_SECTIONS.map((s) => s.key)}
      generatePdf={(sections) =>
        refundReceiptPdfAction({ refundId, sections: sections as RefundReceiptPdfSection[] })
      }
    />
  );
}
