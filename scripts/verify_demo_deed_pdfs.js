/* eslint-disable @typescript-eslint/no-require-imports */
// verify_demo_deed_pdfs.js — extracts text from the generated DEMO deed PDFs
// (inflating pdf-lib's FlateDecode content streams) and checks that every
// expected database value appears in the right document.
const fs = require("fs");
const path = require("path");
const zlib = require("zlib");

const DIR = path.join(__dirname, "..", "supabase", "seed", "demo_deeds");

const EXPECT = {
  "DEMO-DEED-2025-0001": {
    must: [
      "DEMO-DEED-2025-0001", "DEMO / NOT A REAL LEGAL DOCUMENT",
      "Rezaul Karim", "DEMO Land Development Ltd.", "DEMO-202",
      "DEMO Green Valley Phase 2", "DEMO Purbachal, Dhaka",
      "BMR 127", "COMPLETED", "Katha", "DEMO-NID-1001", "01711000001",
      "DEMO-Land-Registration-1001.pdf", "DEMO synthetic deed (settled BMR).",
      "SOFTWARE TESTING ONLY", "NOT VALID", "Page 1 of 4", "Page 4 of 4",
      "DEMO-RCP-0014", "DEMO-RCP-0017", "REGISTRATION FEE", "SOLD",
    ],
    mustNot: ["Farhana Rahman", "Shirin Sultana", "DEMO-301", "DEMO-402", "BMR 126", "BMR 130"],
  },
  "DEMO-DEED-2025-0002": {
    must: [
      "DEMO-DEED-2025-0002", "DEMO / NOT A REAL LEGAL DOCUMENT",
      "Farhana Rahman", "DEMO Land Development Ltd.", "DEMO-301", "DEMO-302", "DEMO-303",
      "DEMO Riverside Extension", "DEMO Keraniganj, Dhaka",
      "BMR 126", "ACTIVE", "Katha", "DEMO-NID-1004", "01711000004",
      "DEMO-Land-Registration-1002.pdf", "DEMO synthetic deed (three-plot BMR).",
      "SOFTWARE TESTING ONLY", "NOT VALID", "Page 1 of 4", "Page 4 of 4",
      "DEMO-RCP-0011", "MUTATION NAMJARI",
    ],
    mustNot: ["Rezaul Karim", "Shirin Sultana", "DEMO-202", "DEMO-402", "BMR 127", "BMR 130"],
  },
  "DEMO-DEED-2025-0003": {
    must: [
      "DEMO-DEED-2025-0003", "DEMO / NOT A REAL LEGAL DOCUMENT",
      "Shirin Sultana", "DEMO Land Development Ltd.", "DEMO-402",
      "DEMO Lakeside Homes", "DEMO Savar, Dhaka",
      "BMR 130", "ACTIVE", "Katha", "DEMO-NID-1008", "01711000008",
      "DEMO-Land-Registration-1003.pdf", "DEMO synthetic deed (registration-charge BMR).",
      "SOFTWARE TESTING ONLY", "NOT VALID", "Page 1 of 4", "Page 4 of 4",
      "DEMO-RCP-0022", "STAMP DUTY", "VAT TAX", "CANCELLED",
    ],
    mustNot: ["Rezaul Karim", "Farhana Rahman", "DEMO-202", "DEMO-301", "BMR 127", "BMR 126"],
  },
};

function extractText(pdfPath) {
  const raw = fs.readFileSync(pdfPath);
  const text = raw.toString("latin1");
  let out = "";
  const re = /stream\r?\n?/g;
  let m;
  while ((m = re.exec(text)) !== null) {
    const start = m.index + m[0].length;
    const end = text.indexOf("endstream", start);
    if (end === -1) continue;
    const chunk = Buffer.from(text.slice(start, end), "latin1");
    try {
      out += zlib.inflateSync(chunk).toString("latin1") + "\n";
    } catch {
      out += chunk.toString("latin1") + "\n"; // uncompressed stream
    }
  }
  // pdf-lib writes drawText payloads as hex strings: <48454C4C4F> Tj
  out = out.replace(/<([0-9A-Fa-f]+)>\s*Tj/g, (_, hex) => {
    const buf = Buffer.from(hex, "hex");
    return buf.toString("latin1");
  });
  return out;
}

let failures = 0;
for (const [deed, spec] of Object.entries(EXPECT)) {
  const p = path.join(DIR, `${deed}.pdf`);
  const text = extractText(p).replace(/\\\(/g, "(").replace(/\\\)/g, ")");
  const missing = spec.must.filter((s) => !text.includes(s));
  const leaked = spec.mustNot.filter((s) => text.includes(s));
  if (missing.length || leaked.length) failures++;
  console.log(`== ${deed} ==`);
  missing.forEach((s) => { console.log(`  MISSING: ${s}`); failures++; });
  leaked.forEach((s) => { console.log(`  LEAKED (wrong record): ${s}`); failures++; });
  if (!missing.length && !leaked.length) console.log("  PASS: all expected values present, no cross-record leakage");
}
process.exit(failures ? 1 : 0);
