import { headers } from "next/headers";
import { NextResponse } from "next/server";

export const dynamic = "force-dynamic";

export async function GET() {
  const h = await headers();
  const nonce = h.get("x-csp-nonce");
  const cspHeader = h.get("content-security-policy") || h.get("content-security-policy-report-only");
  
  return NextResponse.json({
    xCspNoncePresent: !!nonce,
    xCspNonceLength: nonce?.length ?? 0,
    cspHeaderPresent: !!cspHeader,
    cspHeaderLength: cspHeader?.length ?? 0,
    allHeaders: Object.fromEntries(h.entries()),
  });
}