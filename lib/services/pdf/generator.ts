import { PDFDocument, StandardFonts, rgb, type PDFFont, type PDFPage } from "pdf-lib";
import { formatDateTime } from "@/utils/format";

const A4: [number, number] = [595.28, 841.89];
const MARGIN = 44;
const BOTTOM = 56;
const TEXT = rgb(0.13, 0.15, 0.18);
const MUTED = rgb(0.42, 0.45, 0.5);
const ACCENT = rgb(0.11, 0.37, 0.65);
const LINE = rgb(0.85, 0.86, 0.88);
const HEAD_BG = rgb(0.94, 0.95, 0.97);
const ZEBRA = rgb(0.98, 0.98, 0.985);

function clean(value: string): string {
  return value.replace(/[^\x20-\x7E\xA0-\xFF]/g, "");
}

export interface TableSpec {
  headers: string[];
  rows: string[][];
  widths: number[];
  aligns?: Array<"left" | "right" | undefined>;
}

export class PdfBuilder {
  private doc!: PDFDocument;
  private font!: PDFFont;
  private bold!: PDFFont;
  private pages: PDFPage[] = [];
  private page!: PDFPage;
  private y = 0;

  static async create(): Promise<PdfBuilder> {
    const b = new PdfBuilder();
    b.doc = await PDFDocument.create();
    b.font = await b.doc.embedFont(StandardFonts.Helvetica);
    b.bold = await b.doc.embedFont(StandardFonts.HelveticaBold);
    b.addPage();
    return b;
  }

  private addPage(): void {
    this.page = this.doc.addPage(A4);
    this.pages.push(this.page);
    this.y = A4[1] - MARGIN;
  }

  private ensure(height: number): void {
    if (this.y - height < BOTTOM) this.addPage();
  }

  private wrap(text: string, font: PDFFont, size: number, width: number): string[] {
    const words = clean(text).split(/\s+/).filter(Boolean);
    if (words.length === 0) return [""];
    const lines: string[] = [];
    let line = "";
    for (const word of words) {
      const next = line ? `${line} ${word}` : word;
      if (font.widthOfTextAtSize(next, size) <= width) line = next;
      else {
        if (line) lines.push(line);
        line = word;
      }
    }
    if (line) lines.push(line);
    return lines;
  }

  titleBlock({ system, title, subtitle, meta }: { system: string; title: string; subtitle?: string; meta: string[] }): void {
    this.ensure(110);
    this.page.drawText(clean(system), { x: MARGIN, y: this.y, size: 9, font: this.font, color: MUTED });
    this.y -= 20;
    this.page.drawText(clean(title), { x: MARGIN, y: this.y, size: 19, font: this.bold, color: ACCENT });
    this.y -= 16;
    if (subtitle) {
      this.page.drawText(clean(subtitle), { x: MARGIN, y: this.y, size: 11, font: this.font, color: TEXT });
      this.y -= 14;
    }
    for (const m of meta) {
      this.page.drawText(clean(m), { x: MARGIN, y: this.y, size: 9, font: this.font, color: MUTED });
      this.y -= 12;
    }
    this.y -= 6;
    this.page.drawLine({
      start: { x: MARGIN, y: this.y },
      end: { x: A4[0] - MARGIN, y: this.y },
      thickness: 1,
      color: LINE,
    });
    this.y -= 18;
  }

  /** Force the next element onto a fresh page (used to keep very long tables off page 1). */
  pageBreak(): void {
    this.addPage();
  }

  heading(text: string): void {
    this.ensure(46);
    this.y -= 6;
    this.page.drawText(clean(text), { x: MARGIN, y: this.y, size: 12, font: this.bold, color: ACCENT });
    this.y -= 8;
    this.page.drawLine({
      start: { x: MARGIN, y: this.y },
      end: { x: A4[0] - MARGIN, y: this.y },
      thickness: 0.75,
      color: LINE,
    });
    this.y -= 14;
  }

  kv(pairs: Array<[string, string]>): void {
    const valueX = MARGIN + 170;
    const width = A4[0] - MARGIN - valueX;
    for (const [label, value] of pairs) {
      const lines = this.wrap(value || "-", this.font, 10, width);
      this.ensure(lines.length * 14 + 4);
      this.page.drawText(clean(label), { x: MARGIN, y: this.y, size: 10, font: this.font, color: MUTED });
      lines.forEach((line, i) => {
        this.page.drawText(line, { x: valueX, y: this.y - i * 14, size: 10, font: this.bold, color: TEXT });
      });
      this.y -= lines.length * 14 + 4;
    }
    this.y -= 4;
  }

  note(text: string): void {
    const lines = this.wrap(text, this.font, 10, A4[0] - MARGIN * 2);
    this.ensure(lines.length * 14 + 6);
    lines.forEach((line, i) => {
      this.page.drawText(line, { x: MARGIN, y: this.y - i * 14, size: 10, font: this.font, color: MUTED });
    });
    this.y -= lines.length * 14 + 10;
  }

  /** Draw bold status lines, preserving explicit line breaks (e.g. cancellation notices). */
  lines(texts: string[]): void {
    const height = texts.length * 16 + 6;
    this.ensure(height);
    texts.forEach((line, i) => {
      this.page.drawText(clean(line), { x: MARGIN, y: this.y - i * 16, size: 11, font: this.bold, color: TEXT });
    });
    this.y -= height;
  }

  table(spec: TableSpec): void {
    const usable = A4[0] - MARGIN * 2;
    const total = spec.widths.reduce((a, b) => a + b, 0);
    const cols = spec.widths.map((w) => (w / total) * usable);
    const xs: number[] = [];
    let acc = MARGIN;
    for (const w of cols) {
      xs.push(acc);
      acc += w;
    }
    const pad = 5;
    const size = 9;
    const lh = 12;

    const drawHeader = () => {
      this.ensure(34);
      this.page.drawRectangle({
        x: MARGIN,
        y: this.y - pad * 2 - size,
        width: usable,
        height: pad * 2 + size + 3,
        color: HEAD_BG,
      });
      spec.headers.forEach((h, i) => {
        const w = this.bold.widthOfTextAtSize(clean(h), size);
        const x = spec.aligns?.[i] === "right" ? xs[i] + cols[i] - pad - w : xs[i] + pad;
        this.page.drawText(clean(h), { x, y: this.y - pad - size + 1, size, font: this.bold, color: TEXT });
      });
      this.y -= pad * 2 + size + 7;
    };

    drawHeader();

    spec.rows.forEach((row, ri) => {
      const cellLines = row.map((cell, i) =>
        this.wrap(cell ?? "", this.font, size, cols[i] - pad * 2)
      );
      const rowHeight = Math.max(...cellLines.map((l) => l.length)) * lh + pad * 2;
      if (this.y - rowHeight < BOTTOM) drawHeader();
      if (ri % 2 === 1) {
        this.page.drawRectangle({ x: MARGIN, y: this.y - rowHeight, width: usable, height: rowHeight, color: ZEBRA });
      }
      cellLines.forEach((lines, i) => {
        lines.forEach((line, li) => {
          const w = this.font.widthOfTextAtSize(line, size);
          const x = spec.aligns?.[i] === "right" ? xs[i] + cols[i] - pad - w : xs[i] + pad;
          this.page.drawText(line, { x, y: this.y - pad - size + 1 - li * lh, size, font: this.font, color: TEXT });
        });
      });
      this.y -= rowHeight;
      this.page.drawLine({
        start: { x: MARGIN, y: this.y },
        end: { x: A4[0] - MARGIN, y: this.y },
        thickness: 0.5,
        color: LINE,
      });
    });
    this.y -= 16;
  }

  async finish(footerTitle: string): Promise<Uint8Array> {
    const generated = `Generated ${formatDateTime(new Date().toISOString())} UTC`;
    this.pages.forEach((p, i) => {
      p.drawLine({
        start: { x: MARGIN, y: BOTTOM - 14 },
        end: { x: A4[0] - MARGIN, y: BOTTOM - 14 },
        thickness: 0.5,
        color: LINE,
      });
      p.drawText(clean(`${footerTitle} · ${generated}`), {
        x: MARGIN,
        y: BOTTOM - 26,
        size: 8,
        font: this.font,
        color: MUTED,
      });
      const label = `Page ${i + 1} of ${this.pages.length}`;
      p.drawText(label, {
        x: A4[0] - MARGIN - this.font.widthOfTextAtSize(label, 8),
        y: BOTTOM - 26,
        size: 8,
        font: this.font,
        color: MUTED,
      });
    });
    return this.doc.save();
  }
}
