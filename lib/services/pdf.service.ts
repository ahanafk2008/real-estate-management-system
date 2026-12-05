import "server-only";
import { requireStaff } from "@/lib/server/auth";
import { NotFoundError } from "@/lib/server/errors";
import { getBmr, listBmrProperties, listBmrPropertiesByProperties, getBmrsByIds, getBmrPropertiesByIds } from "@/lib/repositories/bmr.repository";
import { getLedger } from "@/lib/repositories/ledger.repository";
import { getCustomer, getCustomersByIds } from "@/lib/repositories/customer.repository";
import { getProject } from "@/lib/repositories/project.repository";
import { getProperty, getPropertiesByIds } from "@/lib/repositories/property.repository";
import { getInstallmentSchedule, getInstallmentsByIds } from "@/lib/repositories/installment.repository";
import { listPayments, getPayment, listPaymentAllocations, getPaymentRefundSummary } from "@/lib/repositories/payment.repository";
import { listDevelopmentCharges, getDevChargesByIds } from "@/lib/repositories/devCharge.repository";
import { getRegistrationChargesByIds } from "@/lib/repositories/registrationCharge.repository";
import { registrationChargeTypeLabel } from "@/lib/registrations/display";
import { getOwnershipHistory } from "@/lib/repositories/ownership.repository";
import { listBmrDocuments } from "@/lib/repositories/document.repository";
import { getBmrRefundSummary, listRefunds, getRefund, listRefundAllocations } from "@/lib/repositories/refund.repository";
import { getSettlementAuditForPayment, getSettlementCancelAuditForBmr } from "@/lib/repositories/settlement.repository";
import { getProfilesByIds } from "@/lib/repositories/profile.repository";
import { formatDate, formatDateTime, formatFileSize, titleCase } from "@/utils/format";
import { hasPendingSchedule } from "@/lib/bmr/schedule";
import { PdfBuilder } from "./pdf/generator";
import { BMR_PDF_SECTIONS, PROPERTY_PDF_SECTIONS, PAYMENT_RECEIPT_PDF_SECTIONS, SETTLEMENT_PDF_SECTIONS, REFUND_RECEIPT_PDF_SECTIONS, type BmrPdfSection, type PropertyPdfSection, type PaymentReceiptPdfSection, type SettlementPdfSection, type RefundReceiptPdfSection, type PdfResult } from "./pdf/sections";

export { BMR_PDF_SECTIONS, PROPERTY_PDF_SECTIONS, PAYMENT_RECEIPT_PDF_SECTIONS, SETTLEMENT_PDF_SECTIONS, REFUND_RECEIPT_PDF_SECTIONS };
export type { BmrPdfSection, PropertyPdfSection, PaymentReceiptPdfSection, SettlementPdfSection, RefundReceiptPdfSection, PdfResult };

const SYSTEM = "Real Estate Management System";

function money(amount: number | null | undefined): string {
  if (amount == null || Number.isNaN(amount)) return "-";
  return `BDT ${new Intl.NumberFormat("en-IN", { maximumFractionDigits: 2 }).format(amount)}`;
}

function sizeText(p: { size: number | null; size_unit: string | null }): string {
  return p.size != null ? `${p.size} ${p.size_unit ?? ""}`.trim() : "-";
}

export async function generateBmrPdf(bmrId: string, sections: BmrPdfSection[]): Promise<PdfResult> {
  await requireStaff();
  const bmr = await getBmr(bmrId);
  if (!bmr) throw new NotFoundError("BMR not found.");

  const [ledger, links, installments, payments, devCharges, ownership, documents, refundSummary] = await Promise.all([
    getLedger(bmrId),
    listBmrProperties(bmrId),
    getInstallmentSchedule(bmrId),
    listPayments({ bmrId, pageSize: 500 }),
    listDevelopmentCharges(bmrId),
    getOwnershipHistory(bmrId),
    listBmrDocuments(bmrId),
    getBmrRefundSummary(bmrId),
  ]);
  if (!ledger) throw new NotFoundError("BMR ledger not found.");

  const [customer, project, properties] = await Promise.all([
    getCustomer(ledger.customer_id),
    getProject(bmr.project_id),
    getPropertiesByIds(links.map((l) => l.property_id)),
  ]);
  const propertyMap = new Map(properties.map((p) => [p.id, p]));
  const ownerIds = [...new Set(ownership.map((o) => o.owner_customer_id))];
  const ownerMap = new Map((await getCustomersByIds(ownerIds)).map((c) => [c.id, c]));

  const activeInstallments = installments.filter((i) => i.status === "ACTIVE");
  const paidCount = activeInstallments.filter((i) => i.paid_amount >= i.amount).length;
  const next = activeInstallments.find((i) => i.paid_amount < i.amount);

  const pdf = await PdfBuilder.create();
  pdf.titleBlock({
    system: SYSTEM,
    title: `BMR Account Statement`,
    subtitle: `BMR ${bmr.bmr_number} · ${titleCase(bmr.status)}`,
    meta: [`Generated ${formatDateTime(new Date().toISOString())} UTC`, `BMR date ${formatDate(bmr.generated_at)}`],
  });

  if (sections.includes("customer")) {
    pdf.heading("Customer Information");
    pdf.kv([
      ["Name", customer?.full_name ?? "-"],
      ["NID", customer?.nid ?? "-"],
      ["Phone", customer ? [customer.phone, customer.alternate_phone].filter(Boolean).join(", ") : "-"],
      ["Email", customer?.email ?? "-"],
      ["Address", customer?.address ?? "-"],
    ]);
  }

  if (sections.includes("bmr")) {
    pdf.heading("BMR Information");
    pdf.kv([
      ["BMR number", String(bmr.bmr_number)],
      ["Status", titleCase(bmr.status)],
      ["BMR date", formatDate(bmr.generated_at)],
      ["Project", project?.name ?? "-"],
      ["Project location", project?.location ?? "-"],
      [
        "Installment plan",
        hasPendingSchedule(bmr)
          ? "Schedule pending"
          : `${bmr.installment_count} x ${money(bmr.installment_amount)}`,
      ],
      ...(bmr.cancelled_at
        ? ([["Cancelled on", `${formatDate(bmr.cancelled_at)}`]] as Array<[string, string]>)
        : []),
    ]);
  }

  if (sections.includes("properties")) {
    pdf.heading("Property Information");
    if (links.length === 0) {
      pdf.note("No properties are linked to this BMR.");
    } else {
      pdf.table({
        headers: ["Plot no.", "Size", "Price", "Booking money", "Received", "Booking date", "Status"],
        aligns: [undefined, "right", "right", "right", "right", undefined, undefined],
        widths: [1.1, 1, 1.3, 1.3, 1.2, 1.2, 1],
        rows: links.map((l) => {
          const p = propertyMap.get(l.property_id);
          return [
            p?.plot_number ?? "-",
            p ? sizeText(p) : "-",
            money(p?.price ?? null),
            money(l.booking_money_amount),
            money(l.booking_money_received),
            formatDate(l.booking_date),
            titleCase(l.status),
          ];
        }),
      });
    }
  }

  if (sections.includes("financial")) {
    pdf.heading("Financial Summary");
    pdf.kv([
      ["Total payable", money(ledger.total_payable)],
      ["Booking money payable", money(ledger.booking_money_payable)],
      ["Booking money paid", money(ledger.booking_money_paid)],
      ["Installments payable", money(ledger.installments_payable)],
      ["Development charges payable", money(ledger.dev_charges_payable)],
      ["Development charges paid", money(ledger.dev_charges_paid)],
      ["Total paid", money(ledger.total_paid)],
      ["Refunded", refundSummary?.refunded_amount != null ? money(refundSummary.refunded_amount) : "BDT 0"],
      ["Remaining balance", money(ledger.remaining)],
    ]);
  }

  if (sections.includes("installments")) {
    pdf.heading("Installment Summary");
    pdf.kv([
      ["Total installments", String(activeInstallments.length)],
      ["Paid installments", String(paidCount)],
      ["Remaining installments", String(Math.max(activeInstallments.length - paidCount, 0))],
      ["Next installment", next ? `#${next.installment_no} · ${money(next.amount)} (${money(next.amount - next.paid_amount)} remaining)` : "None pending"],
    ]);
    if (activeInstallments.length > 0) {
      pdf.table({
        headers: ["No.", "Amount", "Paid", "Remaining", "Status"],
        aligns: [undefined, "right", "right", "right", undefined],
        widths: [0.6, 1.4, 1.4, 1.4, 1.2],
        rows: activeInstallments.map((i) => [
          String(i.installment_no),
          money(i.amount),
          money(i.paid_amount),
          money(Math.max(i.amount - i.paid_amount, 0)),
          i.paid_amount >= i.amount ? "PAID" : "PENDING",
        ]),
      });
    }
  }

  if (sections.includes("ownership")) {
    pdf.heading("Ownership Information");
    const current = ownership.find((o) => o.valid_to == null);
    pdf.kv([["Current owner", current ? ownerMap.get(current.owner_customer_id)?.full_name ?? "-" : ownerMap.get(ownership[0]?.owner_customer_id ?? "")?.full_name ?? "-"]]);
    if (ownership.length > 0) {
      pdf.table({
        headers: ["Owner", "From", "To", "Reason"],
        widths: [1.6, 1.1, 1.1, 1.8],
        rows: ownership.map((o) => [
          ownerMap.get(o.owner_customer_id)?.full_name ?? "-",
          formatDate(o.valid_from),
          o.valid_to ? formatDate(o.valid_to) : "Current",
          o.reason ?? "-",
        ]),
      });
    } else {
      pdf.note("No ownership history recorded.");
    }
  }

  if (sections.includes("devCharges")) {
    pdf.heading("Development Charges");
    if (devCharges.filter((c) => c.status === "ACTIVE").length === 0) {
      pdf.note("No development charges recorded.");
    } else {
      pdf.table({
        headers: ["Description", "Due", "Paid", "Remaining", "Status", "Date"],
        aligns: [undefined, "right", "right", "right", undefined, undefined],
        widths: [2, 1.2, 1.2, 1.2, 1, 1.1],
        rows: devCharges
          .filter((c) => c.status === "ACTIVE")
          .map((c) => [
            c.label ?? "Development charge",
            money(c.amount_due),
            money(c.paid_amount),
            money(Math.max(c.amount_due - c.paid_amount, 0)),
            c.paid_amount >= c.amount_due ? "PAID" : "PENDING",
            formatDate(c.created_at),
          ]),
      });
    }
  }

  if (sections.includes("payments")) {
    pdf.heading("Payment History");
    if (payments.rows.length === 0) {
      pdf.note("No payments recorded.");
    } else {
      const refunds = await Promise.all(payments.rows.map((p) => getPaymentRefundSummary(p.id)));
      pdf.table({
        headers: ["Receipt / Ref", "Date", "Method", "Status", "Amount", "Refunded"],
        aligns: [undefined, undefined, undefined, undefined, "right", "right"],
        widths: [1.9, 1.1, 1.7, 1, 1.2, 1.2],
        rows: payments.rows.map((p, i) => {
          const detail = [p.cheque_number && `Cheque ${p.cheque_number}`, p.bank_name, p.mobile_banking_provider, p.transaction_reference]
            .filter(Boolean)
            .join(", ");
          return [
            [p.receipt_number, detail].filter(Boolean).join(" · ") || "(no receipt)",
            formatDate(p.payment_date),
            titleCase(p.method),
            titleCase(p.status),
            money(p.amount),
            refunds[i]?.refunded_amount ? money(refunds[i].refunded_amount) : "-",
          ];
        }),
      });
    }
  }

  if (sections.includes("documents")) {
    pdf.heading("Document References");
    if (documents.length === 0) {
      pdf.note("No documents uploaded.");
    } else {
      pdf.note("File contents are not embedded; references only.");
      pdf.table({
        headers: ["Type", "Filename", "Size", "Version", "Uploaded"],
        widths: [1.4, 2.6, 0.9, 0.8, 1.2],
        rows: documents.map((d) => [
          titleCase(d.document_type),
          d.original_filename,
          formatFileSize(d.file_size_bytes),
          `v${d.version}`,
          formatDate(d.created_at),
        ]),
      });
    }
  }

  const bytes = await pdf.finish(`${SYSTEM} · BMR ${bmr.bmr_number}`);
  return { filename: `BMR-${bmr.bmr_number}.pdf`, base64: Buffer.from(bytes).toString("base64") };
}

export async function generatePropertyPdf(propertyId: string, sections: PropertyPdfSection[]): Promise<PdfResult> {
  await requireStaff();
  const property = await getProperty(propertyId);
  if (!property) throw new NotFoundError("Property not found.");

  const project = await getProject(property.project_id);
  const allLinks = await listBmrPropertiesByProperties([propertyId]);
  const sorted = allLinks.sort((a, b) => (a.created_at < b.created_at ? 1 : -1));
  const current = sorted.find((l) => l.status === "ACTIVE") ?? sorted.find((l) => l.status === "COMPLETED") ?? null;
  const bmrs = current ? await getBmrsByIds([current.bmr_id]) : [];
  const bmr = bmrs[0] ?? null;
  const ledger = bmr ? await getLedger(bmr.id) : null;
  const customer = bmr ? await getCustomer(bmr.customer_id) : null;
  const devCharges =
    current && bmr
      ? (await listDevelopmentCharges(bmr.id)).filter((c) => c.status === "ACTIVE" && c.bmr_property_id === current.id)
      : [];

  const pdf = await PdfBuilder.create();
  pdf.titleBlock({
    system: SYSTEM,
    title: "Property Report",
    subtitle: `Plot ${property.plot_number} · ${project?.name ?? "-"}`,
    meta: [
      `Generated ${formatDateTime(new Date().toISOString())} UTC`,
      `Status ${titleCase(property.status)}`,
    ],
  });

  if (sections.includes("properties")) {
    pdf.heading("Property Information");
    pdf.kv([
      ["Project", project?.name ?? "-"],
      ["Project location", project?.location ?? "-"],
      ["Plot number", property.plot_number],
      ["Size", sizeText(property)],
      ["Price", money(property.price)],
      ["Status", titleCase(property.status)],
      ["Notes", property.notes ?? "-"],
    ]);
  }

  if (sections.includes("customer")) {
    pdf.heading("Current Customer / BMR");
    if (current && bmr) {
      pdf.kv([
        ["Customer", customer?.full_name ?? "-"],
        ["NID", customer?.nid ?? "-"],
        ["Phone", customer ? [customer.phone, customer.alternate_phone].filter(Boolean).join(", ") : "-"],
        ["BMR number", String(bmr.bmr_number)],
        ["BMR status", titleCase(bmr.status)],
        ["Booking date", formatDate(current.booking_date)],
        ["Link status", titleCase(current.status)],
      ]);
    } else {
      pdf.note("This property is currently unbooked / not assigned to any BMR.");
    }
  }

  if (sections.includes("financial")) {
    pdf.heading("Financial Summary");
    if (!current || !bmr || !ledger) {
      pdf.kv([["Total property price", money(property.price)]]);
      pdf.note("No booking exists; no further financial values can be determined.");
    } else {
      pdf.kv([
        ["Total property price", money(property.price)],
        ["Booking money amount", money(current.booking_money_amount)],
        ["Booking money received", money(current.booking_money_received)],
        ...devCharges.map(
          (c) =>
            [
              `Dev charge: ${c.label ?? "Unlabeled"}`,
              `${money(c.amount_due)} due · ${money(c.paid_amount)} paid · ${money(Math.max(c.amount_due - c.paid_amount, 0))} remaining`,
            ] as [string, string]
        ),
        ["Linked BMR totals", `Payable ${money(ledger.total_payable)} · Paid ${money(ledger.total_paid)} · Remaining ${money(ledger.remaining)}`],
      ]);
      pdf.note("Amounts under 'Linked BMR totals' are tracked at BMR level and may cover multiple plots.");
    }
  }

  if (sections.includes("ownership")) {
    pdf.heading("Ownership / Booking History");
    if (sorted.length === 0) {
      pdf.note("This property has never been booked.");
    } else {
      const bmrsAll = await getBmrsByIds([...new Set(sorted.map((l) => l.bmr_id))]);
      const customers = await getCustomersByIds([...new Set(bmrsAll.map((b) => b.customer_id))]);
      const bmrMap = new Map(bmrsAll.map((b) => [b.id, b]));
      const customerMap = new Map(customers.map((c) => [c.id, c]));
      pdf.table({
        headers: ["BMR", "Customer", "Booked", "Booking money", "Status"],
        aligns: [undefined, undefined, undefined, "right", undefined],
        widths: [0.9, 1.8, 1.1, 1.3, 1],
        rows: sorted.map((l) => {
          const lb = bmrMap.get(l.bmr_id);
          return [
            lb ? `BMR ${lb.bmr_number}` : "-",
            customerMap.get(lb?.customer_id ?? "")?.full_name ?? "-",
            formatDate(l.booking_date),
            money(l.booking_money_amount),
            titleCase(l.status),
          ];
        }),
      });
    }
  }

  const bytes = await pdf.finish(`${SYSTEM} · Plot ${property.plot_number}`);
  return { filename: `Property-${property.plot_number}.pdf`, base64: Buffer.from(bytes).toString("base64") };
}

export async function generatePaymentReceiptPdf(paymentId: string, sections: PaymentReceiptPdfSection[]): Promise<PdfResult> {
  await requireStaff();
  const payment = await getPayment(paymentId);
  if (!payment) throw new NotFoundError("Payment not found.");

  const [allocations, refundSummary, recorder, ledger, allBmrProps] = await Promise.all([
    listPaymentAllocations(paymentId),
    getPaymentRefundSummary(paymentId),
    getProfilesByIds([payment.recorded_by]),
    getLedger(payment.bmr_id),
    listBmrProperties(payment.bmr_id),
  ]);

  const customer = ledger ? await getCustomer(ledger.customer_id) : null;
  const project = ledger ? await getProject(ledger.project_id) : null;

  const installmentIds = allocations.map((a) => a.installment_id).filter(Boolean) as string[];
  const devChargeIds = allocations.map((a) => a.development_charge_id).filter(Boolean) as string[];
  const allocationBmrPropertyIds = allocations.map((a) => a.bmr_property_id).filter(Boolean) as string[];

  const [installments, devCharges, allocBmrProps] = await Promise.all([
    getInstallmentsByIds(installmentIds),
    getDevChargesByIds(devChargeIds),
    getBmrPropertiesByIds(allocationBmrPropertyIds),
  ]);
  const allocProperties = await getPropertiesByIds(allocBmrProps.map((p) => p.property_id));
  const allocPropertyMap = new Map(allocProperties.map((p) => [p.id, p]));
  const instMap = new Map(installments.map((i) => [i.id, i]));
  const devMap = new Map(devCharges.map((d) => [d.id, d]));
  const allocPropLinkMap = new Map(allocBmrProps.map((b) => [b.id, b]));

  // Get all BMR properties for plot display (not just from allocations)
  const bmrPropertyIds = allBmrProps.map((p) => p.property_id);
  const bmrProperties = await getPropertiesByIds(bmrPropertyIds);
  const bmrPropertyMap = new Map(bmrProperties.map((p) => [p.id, p]));

  function allocationLabel(a: (typeof allocations)[number]): string {
    if (a.allocation_type === "INSTALLMENT") {
      const inst = instMap.get(a.installment_id ?? "");
      return `Installment ${inst?.installment_no ?? "—"}`;
    }
    if (a.allocation_type === "DEV_CHARGE") {
      const dc = devMap.get(a.development_charge_id ?? "");
      return dc?.label ?? "Development charge";
    }
    const bp = allocPropLinkMap.get(a.bmr_property_id ?? "");
    const prop = allocPropertyMap.get(bp?.property_id ?? "");
    return `Booking money — Plot ${prop?.plot_number ?? "—"}`;
  }

  const pdf = await PdfBuilder.create();

  const subtitle = payment.receipt_number
    ? `Receipt ${payment.receipt_number} · ${formatDate(payment.payment_date)}`
    : `Payment ${payment.id.slice(0, 8)} · ${formatDate(payment.payment_date)}`;

  pdf.titleBlock({
    system: SYSTEM,
    title: "Payment Receipt",
    subtitle,
    meta: [
      `Generated ${formatDateTime(new Date().toISOString())} UTC`,
      `Status ${titleCase(payment.status)}`,
    ],
  });

  if (sections.includes("payment")) {
    pdf.heading("Payment Identification");
    const pairs: Array<[string, string]> = [
      ["Receipt / Reference", payment.receipt_number ?? "—"],
      ["Payment ID", payment.id],
      ["Date", formatDate(payment.payment_date)],
      ["Status", titleCase(payment.status)],
    ];
    if (payment.method === "CHEQUE") {
      pairs.push(["Cheque Number", payment.cheque_number ?? "—"]);
      pairs.push(["Bank", payment.bank_name ?? "—"]);
      pairs.push(["Cheque Date", payment.cheque_date ? formatDate(payment.cheque_date) : "—"]);
    }
    if (payment.method === "MOBILE_BANKING") {
      pairs.push(["Provider", payment.mobile_banking_provider ?? "—"]);
      pairs.push(["Transaction Reference", payment.transaction_reference ?? "—"]);
    }
    pdf.kv(pairs);
  }

  if (sections.includes("customer")) {
    pdf.heading("Customer / BMR");
    const plotNumbers = bmrPropertyIds
      .map((pid) => bmrPropertyMap.get(pid)?.plot_number)
      .filter(Boolean)
      .join(", ");
    pdf.kv([
      ["Customer", customer?.full_name ?? "—"],
      ["BMR Number", ledger ? String(ledger.bmr_number) : "—"],
      ["Project", project?.name ?? "—"],
      ["Plot / Property", plotNumbers || "—"],
    ]);
  }

  if (sections.includes("financial")) {
    pdf.heading("Financial Information");
    const financialPairs: Array<[string, string]> = [
      ["Amount Received", money(payment.amount)],
      ["Net Received", money(refundSummary?.net_received ?? payment.amount)],
      ["Payment Method", titleCase(payment.method)],
    ];
    if (payment.notes) financialPairs.push(["Notes", payment.notes]);
    pdf.kv(financialPairs);
  }

  if (sections.includes("allocations")) {
    pdf.heading("Allocation Breakdown");
    if (allocations.length === 0) {
      pdf.note("No allocations recorded for this payment.");
    } else {
      const rows = allocations.map((a) => [
        allocationLabel(a),
        titleCase(a.allocation_type),
        money(a.amount),
        titleCase(a.status),
      ]);
      rows.push(["", "", "Total Allocated", money(allocations.reduce((sum, a) => sum + a.amount, 0))]);
      pdf.table({
        headers: ["Target", "Type", "Amount", "Status"],
        aligns: [undefined, undefined, "right", undefined],
        widths: [2.5, 1.2, 1.3, 1],
        rows,
      });
    }
  }

  if (sections.includes("recordedBy")) {
    pdf.heading("Recorded By");
    pdf.kv([["Staff", recorder?.[0]?.full_name ?? "—"]]);
  }

  const bytes = await pdf.finish(`${SYSTEM} · Payment ${payment.receipt_number ?? payment.id.slice(0, 8)}`);
  return { filename: `Payment-Receipt-${payment.receipt_number ?? payment.id.slice(0, 8)}.pdf`, base64: Buffer.from(bytes).toString("base64") };
}

// ---------------------------------------------------------------------------
// Refund receipt — read-only generation from existing refund record.
// All financial values are taken directly from the refund and its allocations;
// no new calculations are introduced.
// ---------------------------------------------------------------------------

export async function generateRefundReceiptPdf(refundId: string, sections: RefundReceiptPdfSection[]): Promise<PdfResult> {
  await requireStaff();
  const refund = await getRefund(refundId);
  if (!refund) throw new NotFoundError("Refund not found.");

  const [allocations, ledger, recorder, approver, payment] = await Promise.all([
    listRefundAllocations(refundId),
    getLedger(refund.bmr_id),
    getProfilesByIds([refund.recorded_by]),
    getProfilesByIds([refund.approved_by]),
    getPayment(refund.payment_id),
  ]);

  const customer = ledger ? await getCustomer(ledger.customer_id) : null;
  const project = ledger ? await getProject(ledger.project_id) : null;

  // Resolve original payment allocations to label reversed targets
  const paymentAllocations = payment ? await listPaymentAllocations(payment.id) : [];
  const allocMap = new Map(paymentAllocations.map((a) => [a.id, a]));
  const installmentIds = paymentAllocations.map((a) => a.installment_id).filter(Boolean) as string[];
  const devChargeIds = paymentAllocations.map((a) => a.development_charge_id).filter(Boolean) as string[];
  const bmrPropertyIds = paymentAllocations.map((a) => a.bmr_property_id).filter(Boolean) as string[];

  const [installments, devCharges, bmrProps] = await Promise.all([
    getInstallmentsByIds(installmentIds),
    getDevChargesByIds(devChargeIds),
    getBmrPropertiesByIds(bmrPropertyIds),
  ]);
  const properties = await getPropertiesByIds(bmrProps.map((p) => p.property_id));
  const propertyMap = new Map(properties.map((p) => [p.id, p]));
  const instMap = new Map(installments.map((i) => [i.id, i]));
  const devMap = new Map(devCharges.map((d) => [d.id, d]));
  const propLinkMap = new Map(bmrProps.map((b) => [b.id, b]));

  function allocationLabel(paymentAllocationId: string): string {
    const a = allocMap.get(paymentAllocationId);
    if (!a) return "Allocation";
    if (a.allocation_type === "INSTALLMENT") {
      return `Installment ${instMap.get(a.installment_id ?? "")?.installment_no ?? "—"}`;
    }
    if (a.allocation_type === "DEV_CHARGE") {
      return devMap.get(a.development_charge_id ?? "")?.label ?? "Development charge";
    }
    const bp = propLinkMap.get(a.bmr_property_id ?? "");
    return `Booking money — Plot ${propertyMap.get(bp?.property_id ?? "")?.plot_number ?? "—"}`;
  }

  const pdf = await PdfBuilder.create();

  const subtitle = `Refund ${refund.id.slice(0, 8)} · ${formatDate(refund.refund_date)}`;

  pdf.titleBlock({
    system: "MERIDIAN - Real Estate OS",
    title: "Refund Receipt",
    subtitle,
    meta: [
      `Generated ${formatDateTime(new Date().toISOString())} UTC`,
      `Status ${titleCase(refund.status)}`,
    ],
  });

  if (sections.includes("header")) {
    pdf.heading("Receipt Header");
    pdf.kv([
      ["System", "MERIDIAN - Real Estate OS"],
      ["Document Type", "Refund Receipt"],
      ["Refund ID", refund.id],
      ["Generated", formatDateTime(new Date().toISOString())],
    ]);
  }

  if (sections.includes("refund")) {
    pdf.heading("Refund Details");
    const pairs: Array<[string, string]> = [
      ["Refund Reference", refund.id],
      ["Date", formatDate(refund.refund_date)],
      ["Status", titleCase(refund.status)],
      ["Amount", money(refund.amount)],
      ["Method", titleCase(refund.method)],
      ["Reason", refund.reason],
    ];
    if (refund.method === "CHEQUE") {
      pairs.push(["Cheque Number", refund.cheque_number ?? "—"]);
      pairs.push(["Bank", refund.bank_name ?? "—"]);
      pairs.push(["Cheque Date", refund.cheque_date ? formatDate(refund.cheque_date) : "—"]);
    }
    if (refund.method === "MOBILE_BANKING") {
      pairs.push(["Provider", refund.mobile_banking_provider ?? "—"]);
      pairs.push(["Transaction Reference", refund.transaction_reference ?? "—"]);
    }
    pdf.kv(pairs);
  }

  if (sections.includes("customer")) {
    pdf.heading("Customer / BMR");
    pdf.kv([
      ["Customer", customer?.full_name ?? "—"],
      ["BMR Number", ledger ? String(ledger.bmr_number) : "—"],
      ["Project", project?.name ?? "—"],
    ]);
  }

  if (sections.includes("payment")) {
    pdf.heading("Original Payment");
    if (payment) {
      pdf.kv([
        ["Payment Reference", payment.receipt_number ?? "—"],
        ["Payment ID", payment.id],
        ["Payment Date", formatDate(payment.payment_date)],
        ["Payment Method", titleCase(payment.method)],
        ["Payment Amount", money(payment.amount)],
        ["Payment Status", titleCase(payment.status)],
      ]);
    } else {
      pdf.note("Original payment record not found.");
    }
  }

  if (sections.includes("allocations")) {
    pdf.heading("Reversed Allocations");
    // The receipt mirrors the refund's full line history: an ACTIVE refund's
    // lines are ACTIVE, and a cancelled refund's lines stay on the receipt as
    // REVERSED rows (cancel_refund flips their status) instead of vanishing
    // from the document and leaving the section empty.
    if (allocations.length === 0) {
      pdf.note("No reversed allocations recorded for this refund.");
    } else {
      const rows = allocations.map((a) => [
        allocationLabel(a.payment_allocation_id),
        money(a.amount),
        titleCase(a.status),
      ]);
      rows.push(["", "Total Reversed", money(allocations.reduce((sum, a) => sum + a.amount, 0))]);
      pdf.table({
        headers: ["Target", "Amount", "Status"],
        aligns: [undefined, "right", undefined],
        widths: [3, 1.5, 1],
        rows,
      });
    }
  }

  if (sections.includes("approval")) {
    pdf.heading("Approval & Record");
    pdf.kv([
      ["Approved By", approver?.[0]?.full_name ?? "—"],
      ["Recorded By", recorder?.[0]?.full_name ?? "—"],
      ["Refund Created", formatDateTime(refund.created_at)],
    ]);
  }

  const bytes = await pdf.finish(`${SYSTEM} · Refund Receipt · ${refund.id.slice(0, 8)}`);
  return { filename: `Refund-Receipt-${refund.id.slice(0, 8)}.pdf`, base64: Buffer.from(bytes).toString("base64") };
}

// ---------------------------------------------------------------------------
// Settlement statement (route id = settlement payment id, same as the
// Settlement Details page). All financial values are read from the
// authoritative ledger view / refund summary — never recomputed here.
// ---------------------------------------------------------------------------
const SETTLEMENT_ALLOCATION_TYPE_LABEL: Record<string, string> = {
  BOOKING: "Booking money",
  INSTALLMENT: "Installment",
  DEV_CHARGE: "Development charge",
  REG_CHARGE: "Registration charge",
};

/** Allocations above this count push the detailed table onto its own page; page 1 keeps the compact summary. */
const SETTLEMENT_DETAIL_TABLE_PAGE_BREAK_AT = 15;

export async function generateSettlementPdf(settlementPaymentId: string, sections: SettlementPdfSection[]): Promise<PdfResult> {
  await requireStaff();

  const payment = await getPayment(settlementPaymentId);
  if (!payment) throw new NotFoundError("Payment not found.");

  // Same settlement identity check as the Settlement Details page: the id is
  // only accepted when the payment is provably the settlement payment of its
  // BMR (settlement-completion audit row written in the same transaction).
  const settlementAudit = await getSettlementAuditForPayment(payment);
  if (!settlementAudit) throw new NotFoundError("Settlement not found.");

  // Authoritative ledger — the financial summary below reads these values as-is.
  const ledger = await getLedger(payment.bmr_id);
  if (!ledger) throw new NotFoundError("BMR ledger not found.");

  const [allocations, refundSummary, refundsResult, customer, project, recorders] = await Promise.all([
    listPaymentAllocations(payment.id),
    getPaymentRefundSummary(payment.id),
    listRefunds({ paymentId: payment.id, pageSize: 100 }),
    getCustomer(ledger.customer_id),
    getProject(ledger.project_id),
    getProfilesByIds([payment.recorded_by]),
  ]);
  const refundsList = refundsResult.rows;
  const recorder = recorders?.[0];

  // Cancellation timestamp (Phase 5 cancellation audit), when the settlement was cancelled.
  const cancelAudit = await getSettlementCancelAuditForBmr(payment.bmr_id);

  // Settlement state derived exactly like the Settlement Details page.
  const isCancelled = payment.status === "CANCELLED" || allocations.some((a) => a.status === "REVERSED");

  // Allocation label lookups — same sources as the Settlement Details page.
  const installmentIds = allocations.map((a) => a.installment_id).filter(Boolean) as string[];
  const devChargeIds = allocations.map((a) => a.development_charge_id).filter(Boolean) as string[];
  const regChargeIds = allocations.map((a) => a.registration_charge_id).filter(Boolean) as string[];
  const bmrPropertyIds = allocations.map((a) => a.bmr_property_id).filter(Boolean) as string[];

  const [installments, devCharges, regCharges, bmrProps] = await Promise.all([
    getInstallmentsByIds(installmentIds),
    getDevChargesByIds(devChargeIds),
    getRegistrationChargesByIds(regChargeIds),
    getBmrPropertiesByIds(bmrPropertyIds),
  ]);
  const properties = await getPropertiesByIds(bmrProps.map((p) => p.property_id));
  const propertyMap = new Map(properties.map((p) => [p.id, p]));
  const instMap = new Map(installments.map((i) => [i.id, i]));
  const devMap = new Map(devCharges.map((d) => [d.id, d]));
  const regMap = new Map(regCharges.map((r) => [r.id, r]));
  const propLinkMap = new Map(bmrProps.map((b) => [b.id, b]));

  function allocationLabel(a: (typeof allocations)[number]): string {
    if (a.allocation_type === "INSTALLMENT") {
      const inst = instMap.get(a.installment_id ?? "");
      return `Installment ${inst?.installment_no ?? "-"}`;
    }
    if (a.allocation_type === "DEV_CHARGE") {
      const dc = devMap.get(a.development_charge_id ?? "");
      return dc?.label ?? "Development charge";
    }
    if (a.allocation_type === "REG_CHARGE") {
      const rc = regMap.get(a.registration_charge_id ?? "");
      if (!rc) return "Registration charge";
      return rc.description
        ? `${registrationChargeTypeLabel(rc.charge_type)} — ${rc.description}`
        : registrationChargeTypeLabel(rc.charge_type);
    }
    const bp = propLinkMap.get(a.bmr_property_id ?? "");
    const prop = propertyMap.get(bp?.property_id ?? "");
    return `Booking money — Plot ${prop?.plot_number ?? "-"}`;
  }

  const pdf = await PdfBuilder.create();

  const subtitle = `BMR ${ledger.bmr_number} · ${customer?.full_name ?? "-"} · ${project?.name ?? "-"}`;

  pdf.titleBlock({
    system: "MERIDIAN - Real Estate OS",
    title: "SETTLEMENT STATEMENT",
    subtitle,
    meta: [
      `Generated ${formatDateTime(new Date().toISOString())} UTC`,
      isCancelled ? "CANCELLED SETTLEMENT" : `Status ${titleCase(ledger.bmr_status)}`,
    ],
  });

  if (sections.includes("settlement")) {
    pdf.heading("Settlement Information");
    const pairs: Array<[string, string]> = [
      ["BMR number", String(ledger.bmr_number)],
      ["Customer", customer?.full_name ?? "-"],
      ["Project", project?.name ?? "-"],
      ["Settlement date", formatDate(payment.payment_date)],
      ["Payment method", titleCase(payment.method)],
      ["Settlement payment", money(payment.amount)],
      ["Payment status", titleCase(payment.status)],
      ["Recorded by", recorder?.full_name ?? "-"],
    ];
    if (payment.receipt_number) pairs.push(["Receipt number", payment.receipt_number]);
    if (payment.notes) pairs.push(["Notes", payment.notes]);
    pdf.kv(pairs);
  }

  if (sections.includes("financial")) {
    pdf.heading(isCancelled ? "Financial Summary (at cancellation)" : "Financial Summary");
    pdf.kv([
      ["Total payable", money(ledger.total_payable)],
      ["Total paid", money(ledger.total_paid)],
      [isCancelled ? "Outstanding (reopened)" : "Remaining balance", money(ledger.remaining)],
      ["Settlement payment", money(payment.amount)],
      ["Net received", money(refundSummary?.net_received ?? payment.amount)],
    ]);
  }

  if (sections.includes("allocations")) {
    pdf.heading(isCancelled ? "Allocation Summary (reversed)" : "Allocation Summary");

    if (allocations.length === 0) {
      pdf.note("No allocations recorded for this settlement payment.");
    } else {
      // Compact summary: count and total per allocation type (the same rows the
      // Settlement Details page shows in its allocation breakdown table).
      const types = ["BOOKING", "INSTALLMENT", "DEV_CHARGE", "REG_CHARGE"] as const;
      const summaryRows: Array<[string, string]> = [];
      for (const type of types) {
        const typeAllocations = allocations.filter((a) => a.allocation_type === type);
        if (typeAllocations.length === 0) continue;
        const total = typeAllocations.reduce((sum, a) => sum + a.amount, 0);
        summaryRows.push([
          SETTLEMENT_ALLOCATION_TYPE_LABEL[type] ?? titleCase(type),
          `${typeAllocations.length} × ${money(total)}`,
        ]);
      }
      pdf.kv(summaryRows);

      if (isCancelled) {
        pdf.note("Settlement allocations were reversed and the BMR was reopened. Amounts below show the original allocation values.");
      }

      // Detailed allocation table — on a fresh page only when the settlement is large.
      if (allocations.length > SETTLEMENT_DETAIL_TABLE_PAGE_BREAK_AT) {
        pdf.pageBreak();
      }
      pdf.heading("Allocation Detail");
      const tableRows = allocations.map((a) => [
        allocationLabel(a),
        SETTLEMENT_ALLOCATION_TYPE_LABEL[a.allocation_type] ?? titleCase(a.allocation_type),
        money(a.amount),
        titleCase(a.status),
      ]);
      tableRows.push(["", "", "Total allocated", money(allocations.reduce((sum, a) => sum + a.amount, 0))]);
      pdf.table({
        headers: ["Target", "Type", "Amount", "Status"],
        aligns: [undefined, undefined, "right", undefined],
        widths: [2.6, 1.3, 1.2, 1],
        rows: tableRows,
      });
    }
  }

  if (sections.includes("refunds")) {
    pdf.heading("Refunds");
    if (refundsList.length === 0) {
      pdf.note("No refunds");
    } else {
      pdf.kv([
        ["Refund count", String(refundsList.length)],
        ["Refunded amount", money(refundSummary?.refunded_amount ?? 0)],
      ]);
      pdf.table({
        headers: ["Date", "Amount", "Method", "Status"],
        aligns: [undefined, "right", undefined, undefined],
        widths: [1.2, 1.2, 1.2, 1],
        rows: refundsList.map((r) => [
          formatDate(r.refund_date),
          money(r.amount),
          titleCase(r.method),
          titleCase(r.status),
        ]),
      });
    }
  }

  if (sections.includes("audit")) {
    pdf.heading(isCancelled ? "Status & Audit" : "Status");
    if (isCancelled) {
      pdf.lines([
        "SETTLEMENT CANCELLED",
        "BMR REOPENED",
        `Settlement payment: ${titleCase(payment.status)}`,
        "Allocations: REVERSED",
        `BMR status: ${titleCase(ledger.bmr_status)}`,
      ]);
    } else {
      pdf.kv([
        ["Settlement Status", "Active"],
        ["BMR Status", titleCase(ledger.bmr_status)],
      ]);
    }

    const auditPairs: Array<[string, string]> = [
      ["Settlement completed", formatDateTime(settlementAudit.created_at)],
    ];
    if (isCancelled && cancelAudit) {
      auditPairs.push(["Settlement cancelled", formatDateTime(cancelAudit.created_at)]);
    }
    auditPairs.push(["Recorded by", recorder?.full_name ?? "-"]);
    pdf.kv(auditPairs);
  }

  const bytes = await pdf.finish(`${SYSTEM} · Settlement Statement · BMR ${ledger.bmr_number}`);
  return { filename: `Settlement-BMR-${ledger.bmr_number}.pdf`, base64: Buffer.from(bytes).toString("base64") };
}
