import { NextResponse } from "next/server";
import { AuthError, NotActiveError, NotAdminError } from "@/lib/server/errors";
import { createAdminDataExport } from "@/lib/services/export.service";

export const runtime = "nodejs";

/**
 * GET /api/export
 *
 * Admin-only data export. Returns a ZIP archive of joined business reports
 * (customers, bmr-sales, installments, payments, development-charges,
 * registration-charges, refunds) as CSV files ready to open in Excel. The
 * archive never contains auth/session/security data.
 *
 * Authorization lives in the service (requireAdmin), so staff and anonymous
 * users cannot reach this endpoint even when they call it directly.
 */
export async function GET() {
  try {
    const { archiveName, archiveBytes } = await createAdminDataExport();
    // buildZip allocates exact-size standalone buffers, so the bytes sit on a
    // regular (non-shared) ArrayBuffer — the cast is safe and satisfies the
    // Blob constructor's ArrayBufferView<ArrayBuffer> requirement.
    const blobBytes = archiveBytes as Uint8Array<ArrayBuffer>;
    return new NextResponse(new Blob([blobBytes], { type: "application/zip" }), {
      headers: {
        "Content-Type": "application/zip",
        "Content-Disposition": `attachment; filename="${archiveName}"`,
        "Content-Length": String(archiveBytes.length),
      },
    });
  } catch (error) {
    if (error instanceof NotAdminError || error instanceof NotActiveError) {
      return NextResponse.json({ error: error.message }, { status: 403 });
    }
    if (error instanceof AuthError) {
      return NextResponse.json({ error: error.message }, { status: 401 });
    }
    throw error;
  }
}