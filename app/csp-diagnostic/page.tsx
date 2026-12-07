import { headers } from "next/headers";
import { Metadata } from "next";

export const metadata: Metadata = {
  title: "CSP Diagnostic",
  description: "Diagnostic endpoint for CSP nonce propagation",
};

export const dynamic = "force-dynamic";

export default async function CspDiagnosticPage() {
  const h = await headers();
  const nonce = h.get("x-csp-nonce");
  const cspHeader = h.get("content-security-policy") || h.get("content-security-policy-report-only");

  return (
    <html lang="en">
      <head>
        <meta charSet="utf-8" />
        <meta name="viewport" content="width=device-width, initial-scale=1" />
        <title>CSP Diagnostic</title>
      </head>
      <body style={{ fontFamily: "monospace", padding: "2rem" }}>
        <h1>CSP Diagnostic</h1>
        <pre style={{ whiteSpace: "pre-wrap" }}>
{JSON.stringify({
  xCspNoncePresent: !!nonce,
  xCspNonceLength: nonce?.length ?? 0,
  cspHeaderPresent: !!cspHeader,
  cspHeaderLength: cspHeader?.length ?? 0,
}, null, 2)}
        </pre>
      </body>
    </html>
  );
}