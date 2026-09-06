/* eslint-disable @typescript-eslint/no-require-imports */
// =============================================================================
// generate_demo_deed_pdfs.js — regenerates the three DEMO Land Registration
// deed PDFs as professional, clearly synthetic multi-page test documents.
//
// Scope (DEMO data-quality task only):
//   * Reads the LIVE local database as the single source of truth (no invented
//     values: deed number, dates, parties, plots, BMR, payments, charges).
//   * Generates one PDF per land_registrations row using pdf-lib (already a
//     project dependency).
//   * Every page carries a diagonal "DEMO / NOT A REAL LEGAL DOCUMENT"
//     watermark plus a footer notice. No seals, signatures, stamps, QR codes
//     or any other government-authentication styling.
//
// Usage:
//   node scripts/generate_demo_deed_pdfs.js            # write PDFs locally
//   node scripts/generate_demo_deed_pdfs.js --upload   # + upsert to Storage
//
// Output:
//   supabase/seed/demo_deeds/DEMO-DEED-2025-0001.pdf  (etc.)
//   Upload target: the EXACT existing land_registrations.document_storage_key
//   in bucket "land-registration-documents" (paths are never changed).
// =============================================================================
const fs = require("fs");
const path = require("path");
const crypto = require("crypto");
const { Client } = require("pg");
const {
  PDFDocument,
  StandardFonts,
  rgb,
  degrees,
} = require("pdf-lib");

// ---------------------------------------------------------------------------
// Config
// ---------------------------------------------------------------------------
const OUT_DIR = path.join(__dirname, "..", "supabase", "seed", "demo_deeds");
const UPLOAD = process.argv.includes("--upload");
const DB = { host: "127.0.0.1", port: 54322, user: "postgres", password: "postgres", database: "postgres" };

// DEMO palette — deliberately "software test artifact", not government paper.
const INK = rgb(0.13, 0.15, 0.18);
const MUTED = rgb(0.42, 0.45, 0.5);
const ACCENT = rgb(0.55, 0.12, 0.12); // deep red for DEMO markings
const LINE = rgb(0.78, 0.8, 0.83);
const BAND = rgb(0.96, 0.97, 0.98);
const LABEL_COL = 170;

// ---------------------------------------------------------------------------
// DB helpers (source of truth)
// ---------------------------------------------------------------------------
async function loadDemoData() {
  const c = new Client(DB);
  await c.connect();

  const lrs = await c.query(
    `select lr.id, lr.deed_number, to_char(lr.registration_date, 'YYYY-MM-DD') as registration_date,
            lr.purchaser_name, lr.seller_name, lr.plot_size, lr.plot_size_unit,
            lr.document_storage_key, lr.document_file_name, lr.document_file_size,
            lr.document_mime_type, lr.notes, lr.created_at, lr.bmr_id,
            b.bmr_number, b.status as bmr_status, b.installment_count, b.installment_amount,
            cu.id as customer_id, cu.full_name as customer_name, cu.nid, cu.phone as customer_phone,
            cu.address as customer_address, cu.profession as customer_profession,
            prj.name as project_name, prj.location as project_location,
            pf.full_name as registered_by
     from land_registrations lr
     join bmr_accounts b on b.id = lr.bmr_id
     join customers cu on cu.id = b.customer_id
     join projects prj on prj.id = b.project_id
     left join profiles pf on pf.id = lr.registered_by
     where lr.deed_number like 'DEMO-DEED-%'
     order by lr.deed_number`
  );

  const out = [];
  for (const lr of lrs.rows) {
    const plots = await c.query(
      `select pr.id as property_id, pr.plot_number, pr.size, pr.size_unit, pr.status as property_status,
              bp.status as link_status, to_char(bp.booking_date, 'YYYY-MM-DD') as booking_date,
              bp.booking_money_amount, bp.booking_money_received,
              prj.name as project_name, prj.location as project_location
       from bmr_properties bp
       join properties pr on pr.id = bp.property_id
       join projects prj on prj.id = pr.project_id
       where bp.bmr_id = $1
       order by pr.plot_number`,
      [lr.bmr_id]
    );

    const payments = await c.query(
      `select to_char(payment_date, 'YYYY-MM-DD') as payment_date, amount, method,
              coalesce(receipt_number, '-') as receipt_number, status
       from payments where bmr_id = $1 order by payment_date`,
      [lr.bmr_id]
    );
    const payTotals = await c.query(
      `select sum(amount) as total, count(*)::int as n from payments where bmr_id = $1 and status = 'ACTIVE'`,
      [lr.bmr_id]
    );

    const charges = await c.query(
      `select charge_type, amount, status from registration_charges
       where bmr_id = $1 order by charge_type`,
      [lr.bmr_id]
    );

    out.push({
      ...lr,
      lr_id: lr.id,
      plots: plots.rows,
      payments: payments.rows,
      payments_total: payTotals.rows[0].total,
      payments_count: payTotals.rows[0].n,
      charges: charges.rows,
    });
  }

  await c.end();
  return out;
}

// ---------------------------------------------------------------------------


// ---------------------------------------------------------------------------
// PDF layout
// ---------------------------------------------------------------------------
class Doc {
  constructor(data, fonts) {
    this.data = data;
    this.fonts = fonts;
    this.W = 595.28;
    this.H = 841.89;
    this.M = 56; // margin
    this.pages = [];
    this.y = 0;
    this.pdf = null;
  }

  async build() {
    this.pdf = await PDFDocument.create();
    // StandardFonts values are names; embed real PDFFont instances per document.
    this.fonts = {
      times: await this.pdf.embedFont(StandardFonts.TimesRoman),
      timesBold: await this.pdf.embedFont(StandardFonts.TimesRomanBold),
      helv: await this.pdf.embedFont(StandardFonts.Helvetica),
      helvBold: await this.pdf.embedFont(StandardFonts.HelveticaBold),
    };

    this.pdf.setTitle(`DEMO Deed ${this.data.deed_number} - REMS DEMO (NOT A REAL LEGAL DOCUMENT)`);
    this.pdf.setSubject("REMS DEMO synthetic test document - no legal validity");
    this.pdf.setCreator("REMS DEMO data-quality script");
    this.pdf.setProducer("REMS DEMO (pdf-lib) - synthetic test artifact");

    // -- Page 1: cover / document info / parties / property / relationships --
    this.addPage();
    this.drawTitleBlock();
    this.drawDemoBanner();
    this.section("1. Document Information");
    this.kvTable([
      ["Deed Number", this.data.deed_number],
      ["Registration Date", this.data.registration_date],
      ["Registration / Reference", this.data.document_file_name],
      ["Record Reference (UUID)", this.data.lr_id],
      ["Document Status", "DEMO / TEST RECORD"],
    ]);

    this.section("2. Parties");
    this.subhead("Purchaser");
    this.kvTable([
      ["Full Name", this.data.purchaser_name],
      ["Customer Reference", `DEMO customer record ${this.data.customer_id}`],
      ["Customer NID (DEMO)", this.data.nid],
      ["Contact (DEMO)", `${this.data.customer_phone} | ${this.data.customer_address}`],
    ]);
    this.subhead("Seller");
    this.kvTable([
      ["Company Name", this.data.seller_name],
      ["Role", "DEMO vendor entity (synthetic)"],
    ]);

    this.section("3. Property Information");
    const p0 = this.data.plots[0];
    this.kvTable([
      ["Plot Number", p0.plot_number],
      ["Project", this.data.project_name],
      ["Plot Size (registered)", `${Number(this.data.plot_size).toFixed(2)} ${this.data.plot_size_unit}`],
      ["Unit", this.data.plot_size_unit],
      ["Location (DEMO)", this.data.project_location],
      ["Plot Status", `${p0.property_status} (plot) / ${p0.link_status} (BMR link)`],
    ]);

    this.section("4. REMS Relationship");
    this.kvTable([
      ["Related BMR", `BMR ${this.data.bmr_number} (${this.data.bmr_status})`],
      ["Customer", `${this.data.customer_name} - ${this.data.customer_id}`],
      ["Property", `${p0.plot_number} (${this.data.project_name})`],
      ["Land Registration Record", this.data.lr_id],
    ], { truncate: true });

    this.noticeBox(
      "REMS DEMO RECORD",
      "This document exists solely for software testing and demonstration of the " +
        "REMS Land Registration workflow. It has no legal validity."
    );

    this.buildPage2();
    this.buildPage2b();
    this.buildPage3();
    this.buildPage4();

    // -- Watermarks + footers on every page (final pass) ----------------------
    const n = this.pages.length;
    this.pages.forEach((page, i) => {
      this.drawWatermark(page);
      this.drawFooter(page, i + 1, n);
    });

    return this.pdf.save();
  }
  // Generic grid table with a header row.
  table(header, rows, widths) {
    const { helv, helvBold } = this.fonts;
    const rowH = 15;
    const drawRow = (cells, bold, zebra) => {
      this.checkSpace(rowH + 4);
      const page = this.pages[this.pages.length - 1];
      if (zebra) {
        page.drawRectangle({
          x: this.M, y: this.y - rowH + 3, width: this.W - 2 * this.M, height: rowH,
          color: BAND,
        });
      }
      let x = this.M + 4;
      cells.forEach((cell, i) => {
        page.drawText(String(cell), {
          x, y: this.y - rowH + 8, size: 8.4,
          font: bold ? helvBold : helv,
          color: bold ? INK : MUTED,
        });
        x += widths[i];
      });
      this.y -= rowH;
      page.drawLine({
        start: { x: this.M, y: this.y + 4 }, end: { x: this.W - this.M, y: this.y + 4 },
        thickness: bold ? 0.8 : 0.4, color: LINE,
      });
    };
    drawRow(header, true, false);
    rows.forEach((r, i) => drawRow(r, false, i % 2 === 1));
    this.y -= 8;
  }

  noticeBox(title, text) {
    const { helvBold, helv } = this.fonts;
    this.checkSpace(70);
    const page = this.pages[this.pages.length - 1];
    const h = 50;
    this.y -= 4;
    page.drawRectangle({
      x: this.M, y: this.y - h, width: this.W - 2 * this.M, height: h,
      color: rgb(0.97, 0.97, 0.98), borderColor: MUTED, borderWidth: 0.8,
    });
    page.drawText(title, {
      x: this.M + 12, y: this.y - 17, size: 9.5, font: helvBold, color: ACCENT,
    });
    // wrap body text
    const size = 8.4;
    const maxW = this.W - 2 * this.M - 24;
    const words = text.split(" ");
    let line = "";
    let ly = this.y - 30;
    for (const w of words) {
      const attempt = line ? line + " " + w : w;
      if (helv.widthOfTextAtSize(attempt, size) > maxW) {
        page.drawText(line, { x: this.M + 12, y: ly, size, font: helv, color: MUTED });
        ly -= 10;
        line = w;
      } else {
        line = attempt;
      }
    }
    if (line) page.drawText(line, { x: this.M + 12, y: ly, size, font: helv, color: MUTED });
    this.y -= h + 8;
  }


  drawDemoBanner() {
    const page = this.pages[this.pages.length - 1];
    const { helvBold, helv } = this.fonts;
    const h = 46;
    page.drawRectangle({
      x: this.M, y: this.y - h, width: this.W - 2 * this.M, height: h,
      color: rgb(1, 0.95, 0.95), borderColor: ACCENT, borderWidth: 1.4,
    });
    page.drawText("DEMO / NOT A REAL LEGAL DOCUMENT", {
      x: this.M + 14, y: this.y - 18, size: 13, font: helvBold, color: ACCENT,
    });
    page.drawText(
      "Synthetic software-test document generated inside the REMS demo environment. " +
        "It has no legal validity.",
      { x: this.M + 14, y: this.y - 32, size: 8.5, font: helv, color: INK }
    );
    this.y -= h + 12;
  }

  section(title) {
    const { helvBold } = this.fonts;
    this.y -= 4;
    this.checkSpace(46);
    const page = this.pages[this.pages.length - 1];
    page.drawText(title.toUpperCase(), {
      x: this.M, y: this.y - 10, size: 10.5, font: helvBold, color: ACCENT,
    });
    this.y -= 14;
    this.rule(0.6);
    this.y -= 8;
  }

  subhead(title) {
    const { helvBold } = this.fonts;
    this.checkSpace(30);
    this.y -= 2;
    const page = this.pages[this.pages.length - 1];
    page.drawText(title, { x: this.M, y: this.y - 9, size: 9.5, font: helvBold, color: INK });
    this.y -= 16;
  }

  rule(thickness = 0.8) {
    const page = this.pages[this.pages.length - 1];
    page.drawLine({
      start: { x: this.M, y: this.y },
      end: { x: this.W - this.M, y: this.y },
      thickness, color: LINE,
    });
  }

  // Two-column label/value list with hairlines.
  kvTable(rows, opts = {}) {
    const { helv, helvBold } = this.fonts;
    const rowH = 15;
    for (const [label, value] of rows) {
      this.checkSpace(rowH + 4);
      const page = this.pages[this.pages.length - 1];
      const maxW = this.W - 2 * this.M - LABEL_COL - 8;
      let text = String(value);
      if (opts.truncate) {
        while (helv.widthOfTextAtSize(text, 8.8) > maxW && text.length > 4) {
          text = text.slice(0, -2);
        }
        if (text !== String(value)) text += "...";
      }
      page.drawText(label, {
        x: this.M + 2, y: this.y - rowH + 5, size: 8.8, font: helvBold, color: MUTED,
      });
      page.drawText(text, {
        x: this.M + LABEL_COL, y: this.y - rowH + 5, size: 8.8, font: helv, color: INK,
      });
      this.y -= rowH;
      page.drawLine({
        start: { x: this.M, y: this.y + 3 }, end: { x: this.W - this.M, y: this.y + 3 },
        thickness: 0.4, color: LINE,
      });
    }
    this.y -= 6;
  }


  buildPage3() {
    // -- Page 3: schedule of property + registration charges -----------------
    this.addPage();
    this.drawRunningHead();
    this.section("8. Schedule of Property");
    this.para(
      "All rows below are read directly from the REMS demo database for this land " +
        "registration's related BMR."
    );
    this.table(
      ["Plot No.", "Project", "Size", "Unit", "Booking", "Received", "Status"],
      this.data.plots.map((p) => [
        p.plot_number,
        p.project_name.replace("DEMO ", ""),
        Number(p.size).toFixed(2),
        p.size_unit,
        Number(p.booking_money_amount).toLocaleString("en-US", { minimumFractionDigits: 2 }),
        Number(p.booking_money_received).toLocaleString("en-US", { minimumFractionDigits: 2 }),
        p.link_status,
      ]),
      [68, 122, 46, 48, 92, 92, 65]
    );
    this.kvTable([
      ["Related BMR", `BMR ${this.data.bmr_number} (${this.data.bmr_status})`],
      ["Purchaser", this.data.purchaser_name],
      ["Seller", this.data.seller_name],
      ["Registration Date", this.data.registration_date],
      ["Deed Number", this.data.deed_number],
    ]);

    this.section("9. Registration Charges on the Related BMR");
    this.table(
      ["Charge Type", "Amount", "Status"],
      this.data.charges.map((ch) => [
        ch.charge_type.replace(/_/g, " "),
        Number(ch.amount).toLocaleString("en-US", { minimumFractionDigits: 2 }),
        ch.status,
      ]),
      [200, 150, 188]
    );
  }

  buildPage4() {
    // -- Page 4: document verification summary -------------------------------
    this.addPage();
    this.drawRunningHead();
    this.section("10. Document Verification Summary");
    this.kvTable([
      ["Document Type", "DEMO Deed"],
      ["Record Type", "Land Registration"],
      ["System", "REMS DEMO"],
      ["Legal Status", "NOT VALID"],
      ["Purpose", "SOFTWARE TESTING ONLY"],
    ]);
    this.kvTable([
      ["Land Registration ID", this.data.lr_id],
      ["Related BMR ID", this.data.bmr_id],
      ["Customer ID", this.data.customer_id],
      ["Storage Bucket", "land-registration-documents"],
      ["Storage Key", this.data.document_storage_key],
      ["Generated", fmtDateTs(Date.now())],
      ["Generated By", "REMS DEMO data-quality script (pdf-lib)"],
    ], { truncate: true });

    this.noticeBox(
      "DEMO / NOT A REAL LEGAL DOCUMENT",
      "This PDF is a synthetic software-test artifact produced inside the REMS demo " +
        "environment. It is not a deed, not a government form, and carries no legal " +
        "force. It intentionally contains no seal, signature, stamp, certificate or " +
        "verification code."
    );
  }

  drawRunningHead() {
    const page = this.pages[this.pages.length - 1];
    const { helvBold } = this.fonts;
    page.drawText("REMS DEMO ENVIRONMENT - SYNTHETIC TEST DOCUMENT", {
      x: this.M,
      y: this.y - 4,
      size: 8,
      font: helvBold,
      color: ACCENT,
    });
    page.drawText(this.data.deed_number, {
      x: this.W - this.M - helvBold.widthOfTextAtSize(this.data.deed_number, 8),
      y: this.y - 4,
      size: 8,
      font: helvBold,
      color: MUTED,
    });
    this.y -= 22;
    this.rule();
    this.y -= 8;
  }

  drawTitleBlock() {
    const page = this.pages[0];
    const { helvBold, timesBold } = this.fonts;
    page.drawRectangle({
      x: 0, y: this.H - 86, width: this.W, height: 86,
      color: BAND,
    });
    page.drawLine({
      start: { x: 0, y: this.H - 86 }, end: { x: this.W, y: this.H - 86 },
      thickness: 1.2, color: ACCENT,
    });
    page.drawText("REAL ESTATE MANAGEMENT SYSTEM - DEMO ENVIRONMENT", {
      x: this.M, y: this.H - 40, size: 9, font: helvBold, color: MUTED,
    });
    page.drawText("DEMO DEED / PROPERTY TRANSFER RECORD", {
      x: this.M, y: this.H - 66, size: 17, font: timesBold, color: INK,
    });
    this.y = this.H - 104;
  }


  buildPage2() {
    // -- Page 2: transaction summary ----------------------------------------
    this.addPage();
    this.drawRunningHead();
    this.section("5. Transaction / Registration Summary");
    this.para(
      `The following summary restates the DEMO transaction already recorded in the REMS ` +
        `demo database for ${this.data.deed_number}. All parties, projects and amounts are ` +
        `synthetic test values.`
    );
    const bookingDates = this.data.plots
      .map((p) => p.booking_date)
      .filter((v, i, a) => a.indexOf(v) === i)
      .join(", ");
    this.kvTable([
      ["Related BMR", `BMR ${this.data.bmr_number}`],
      ["BMR Status", this.data.bmr_status],
      ["Booking Date", bookingDates],
      ["Booking Money (agreed)", money(this.data.plots.reduce((s, p) => s + Number(p.booking_money_amount), 0))],
      ["Booking Money (received)", money(this.data.plots.reduce((s, p) => s + Number(p.booking_money_received), 0))],
      ["Installment Plan", `${this.data.installment_count} installments of ${money(this.data.installment_amount)}`],
      ["Payments Recorded (ACTIVE)", `${this.data.payments_count} payment(s) totalling ${money(this.data.payments_total)}`],
    ]);

    this.subhead("Payments in the DEMO database");
    this.table(
      ["Date", "Method", "Receipt", "Amount", "Status"],
      this.data.payments.map((p) => [
        p.payment_date,
        p.method,
        p.receipt_number,
        Number(p.amount).toLocaleString("en-US", { minimumFractionDigits: 2 }),
        p.status,
      ]),
      [90, 105, 110, 90, 88]
    );
  }

  buildPage2b() {
    this.section("6. Property Description");
    const p0 = this.data.plots[0];
    const multi = this.data.plots.length > 1;
    this.para(
      `${this.data.purchaser_name} is recorded in the REMS demo environment as the purchaser of ` +
        `${Number(this.data.plot_size).toFixed(2)} ${this.data.plot_size_unit} in ` +
        `${this.data.project_name}, a synthetic demo project located at ` +
        `${this.data.project_location}. The registration covers ` +
        (multi
          ? `${this.data.plots.length} plots (${this.data.plots.map((p) => p.plot_number).join(", ")})`
          : `plot ${p0.plot_number}`) +
        `, linked to BMR ${this.data.bmr_number}. This description uses only values stored in ` +
        `the REMS demo database and makes no real-world claim.`
    );

    this.section("7. Registration Information");
    this.kvTable([
      ["Deed Number", this.data.deed_number],
      ["Registration Date", this.data.registration_date],
      ["Purchaser (per record)", this.data.purchaser_name],
      ["Seller (per record)", this.data.seller_name],
      ["Registered By", `${this.data.registered_by} (REMS demo admin profile)`],
      ["Record Created", fmtDateTs(this.data.created_at)],
      ["Record Notes", this.data.notes],
      ["Stored File", this.data.document_file_name],
      ["MIME Type", this.data.document_mime_type],
    ]);

    this.noticeBox(
      "INTERNAL REMS REFERENCE",
      "REMS DEMO RECORD - This document exists solely for software testing and " +
        "demonstration. It has no legal validity."
    );
  }


  para(text) {
    const { times } = this.fonts;
    const size = 9.6;
    const lineH = 13.5;
    const maxW = this.W - 2 * this.M;
    const words = text.split(" ");
    let line = "";
    const flush = () => {
      if (!line) return;
      this.checkSpace(lineH);
      const page = this.pages[this.pages.length - 1];
      page.drawText(line, { x: this.M, y: this.y - 9, size, font: times, color: INK });
      this.y -= lineH;
      line = "";
    };
    for (const w of words) {
      const attempt = line ? line + " " + w : w;
      if (times.widthOfTextAtSize(attempt, size) > maxW) {
        flush();
        line = w;
      } else {
        line = attempt;
      }
    }
    flush();
    this.y -= 6;
  }

  drawWatermark(page) {
    const { helvBold } = this.fonts;
    const text = "DEMO / NOT A REAL LEGAL DOCUMENT";
    const size = 34;
    const tw = helvBold.widthOfTextAtSize(text, size);
    page.drawText(text, {
      x: (this.W - tw * 0.7071) / 2 + 30,
      y: (this.H - tw * 0.7071) / 2 - 20,
      size,
      font: helvBold,
      color: rgb(0.62, 0.15, 0.15),
      opacity: 0.1,
      rotate: degrees(45),
    });
  }

  drawFooter(page, pageNo, pageCount) {
    const { helv, helvBold } = this.fonts;
    const y = 34;
    page.drawLine({
      start: { x: this.M, y: y + 14 }, end: { x: this.W - this.M, y: y + 14 },
      thickness: 0.5, color: LINE,
    });
    page.drawText("REMS DEMO RECORD - NOT A REAL LEGAL DOCUMENT - SOFTWARE TESTING ONLY", {
      x: this.M, y, size: 7.2, font: helvBold, color: ACCENT,
    });
    const right = `${this.data.deed_number} · Page ${pageNo} of ${pageCount}`;
    page.drawText(right, {
      x: this.W - this.M - helv.widthOfTextAtSize(right, 7.5), y, size: 7.5, font: helv, color: MUTED,
    });
  }

  checkSpace(need) {
    if (this.y - need < this.M + 30) {
      this.addPage();
      this.drawRunningHead();
    }
  }

  addPage() {
    const page = this.pdf.addPage([this.W, this.H]);
    this.pages.push(page);
    this.y = this.H - this.M;
    return page;
  }
}

// ---------------------------------------------------------------------------


// Formatting helpers
// ---------------------------------------------------------------------------
function money(v) {
  const n = Number(v);
  return (
    n.toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 }) +
    " BDT"
  );
}
function fmtDateTs(ts) {
  return new Date(ts).toISOString().slice(0, 10);
}

// ---------------------------------------------------------------------------
// Storage upload (same mechanism as supabase/seed/demo_documents.ps1)
// ---------------------------------------------------------------------------
function envValue(name) {
  if (process.env[name]) return process.env[name];
  const envPath = path.join(__dirname, "..", ".env.local");
  const content = fs.readFileSync(envPath, "utf8");
  const m = content.match(new RegExp("^\\s*" + name + "\\s*=\\s*(.*?)\\s*$", "m"));
  return m ? m[1] : null;
}

async function uploadToStorage(serviceKey, endpoint, bucket, key, bytes) {
  const uri = `${endpoint}/storage/v1/object/${bucket}/${key}`;
  const res = await fetch(uri, {
    method: "POST",
    headers: {
      apikey: serviceKey,
      Authorization: `Bearer ${serviceKey}`,
      "Content-Type": "application/pdf",
      "x-upsert": "true",
    },
    body: bytes,
  });
  if (!res.ok) {
    throw new Error(`upload failed HTTP ${res.status}: ${await res.text()}`);
  }
  return res.status;
}

async function downloadFromStorage(serviceKey, endpoint, bucket, key) {
  const uri = `${endpoint}/storage/v1/object/${bucket}/${key}`;
  const res = await fetch(uri, {
    headers: { apikey: serviceKey, Authorization: `Bearer ${serviceKey}` },
  });
  if (!res.ok) throw new Error(`download failed HTTP ${res.status}`);
  return Buffer.from(await res.arrayBuffer());
}

function sha256(buf) {
  return crypto.createHash("sha256").update(buf).digest("hex");
}

// ---------------------------------------------------------------------------
// Main
// ---------------------------------------------------------------------------
(async () => {
  fs.mkdirSync(OUT_DIR, { recursive: true });
  const records = await loadDemoData();
  if (records.length !== 3) {
    throw new Error(`Expected 3 DEMO land registrations, found ${records.length}`);
  }

  const fonts = {
    times: StandardFonts.TimesRoman,
    timesBold: StandardFonts.TimesRomanBold,
    helv: StandardFonts.Helvetica,
    helvBold: StandardFonts.HelveticaBold,
  };

  const results = [];
  for (const data of records) {
    const doc = new Doc(data, fonts);
    const bytes = await doc.build();
    const localPath = path.join(OUT_DIR, `${data.deed_number}.pdf`);
    fs.writeFileSync(localPath, Buffer.from(bytes));
    const pdf = await PDFDocument.load(bytes);
    const rec = {
      deed: data.deed_number,
      localPath,
      storageKey: data.document_storage_key,
      pages: pdf.getPageCount(),
      bytes: bytes.length,
      sha256: sha256(Buffer.from(bytes)),
    };
    results.push(rec);
    console.log(
      `generated ${rec.deed}: ${rec.pages} pages, ${rec.bytes} bytes -> ${rec.localPath}`
    );
  }

  // Uniqueness check (Check 3): every PDF must be its own document.
  const hashes = new Set(results.map((r) => r.sha256));
  if (hashes.size !== 3) throw new Error("Generated PDFs are not unique!");
  console.log("uniqueness: all 3 PDFs distinct (sha256)");

  if (UPLOAD) {
    const serviceKey = envValue("SUPABASE_SERVICE_ROLE_KEY");
    let endpoint = envValue("NEXT_PUBLIC_SUPABASE_URL") || "http://127.0.0.1:54321";
    if (endpoint.endsWith("/")) endpoint = endpoint.slice(0, -1);

    for (const r of results) {
      const bytes = fs.readFileSync(r.localPath);
      const status = await uploadToStorage(
        serviceKey, endpoint, "land-registration-documents", r.storageKey, bytes
      );
      const back = await downloadFromStorage(
        serviceKey, endpoint, "land-registration-documents", r.storageKey
      );
      const match = sha256(back) === r.sha256;
      console.log(
        `uploaded ${r.deed}: bucket=land-registration-documents key=${r.storageKey} HTTP ${status} ` +
          `verify=${match ? "OK (byte-identical round-trip)" : "MISMATCH"}`
      );
      if (!match) throw new Error(`Round-trip mismatch for ${r.deed}`);
    }
  }

  console.log("DONE");
})().catch((e) => {
  console.error("ERR", e);
  process.exit(1);
});

