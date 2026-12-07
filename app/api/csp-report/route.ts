import { NextRequest, NextResponse } from "next/server";
import { isIP } from "net";

// In-memory rate limit store (per-process only).
// WARNING: This is NOT a distributed rate limiter. In production with multiple
// instances or serverless functions, each instance has its own counter.
// For true distributed rate limiting, use Redis/Upstash or a shared store.
// This implementation is a bounded local fallback with documented limitations.
const rateLimitStore = new Map<
  string,
  { count: number; resetAt: number }
>();

const RATE_LIMIT_WINDOW_MS = 60_000; // 1 minute
const MAX_REPORTS_PER_WINDOW = 100;
const MAX_BODY_SIZE = 10 * 1024; // 10 KB
const MAX_ENTRIES = 10000; // Maximum entries in rate limit store
const MAX_REPORTS_PER_REQUEST = 20; // Maximum reports per single request

function getClientIp(request: NextRequest): string {
  // x-vercel-forwarded-for: set by Vercel's edge network.
  // UNVERIFIED: Trustworthiness depends on Vercel infrastructure guarantees.
  // This code review cannot confirm the deployment infrastructure.
  // If missing in production, use a shared "unknown" bucket.
  const vercelForwarded = request.headers.get("x-vercel-forwarded-for");
  if (vercelForwarded) {
    const ip = vercelForwarded.split(",")[0]?.trim();
    if (ip && isValidIp(ip)) return ip;
  }
  // Do NOT fall back to X-Forwarded-For or X-Real-IP which can be spoofed by clients.
  return "unknown";
}

function isValidIp(ip: string): boolean {
  // Use Node.js built-in isIP: returns 4 (IPv4), 6 (IPv6), or 0 (invalid).
  // Available in Next.js Node.js runtime (middleware default).
  return isIP(ip) !== 0;
}

function checkRateLimit(key: string): boolean {
  const now = Date.now();
  const record = rateLimitStore.get(key);
  if (!record || now > record.resetAt) {
    // Clean up expired entries opportunistically
    if (rateLimitStore.size >= MAX_ENTRIES) {
      const entries = Array.from(rateLimitStore.entries());
      entries.sort((a, b) => a[1].resetAt - b[1].resetAt);
      const toDelete = entries.slice(0, rateLimitStore.size - MAX_ENTRIES + 1);
      for (const [key] of toDelete) {
        rateLimitStore.delete(key);
      }
    }
    // Strict enforcement: if still at capacity after cleanup, reject
    if (rateLimitStore.size >= MAX_ENTRIES) {
      return false;
    }
    rateLimitStore.set(key, { count: 1, resetAt: now + RATE_LIMIT_WINDOW_MS });
    return true;
  }
  if (record.count >= MAX_REPORTS_PER_WINDOW) {
    return false;
  }
  record.count++;
  return true;
}

interface CspReport {
  "blocked-uri"?: string;
  "violated-directive"?: string;
  "original-policy"?: string;
  disposition?: string;
  "document-uri"?: string;
  referrer?: string;
  "status-code"?: number;
  [key: string]: unknown;
}

function sanitizeUrl(value: string): string {
  // Only retain origin for HTTP/HTTPS URLs. Strip path, query, fragment.
  // For non-HTTP(S) schemes (data:, blob:, javascript:, etc.), return a generic placeholder.
  // For unparsable URLs, return "invalid-uri".
  try {
    const url = new URL(value);
    if (url.protocol === "http:" || url.protocol === "https:") {
      return url.origin;
    }
    return "non-http-uri";
  } catch {
    return "invalid-uri";
  }
}

function sanitizeReport(report: unknown): Record<string, unknown> | null {
  if (!report || typeof report !== "object") return null;

  // CSP reports wrap the actual report in a "csp-report" key.
  const cspReport = ((report as Record<string, unknown>)["csp-report"] ?? report) as {
    "blocked-uri"?: string;
    "violated-directive"?: string;
    "original-policy"?: string;
    disposition?: string;
    "document-uri"?: string;
    referrer?: string;
    "status-code"?: number;
    [key: string]: unknown;
  };

  // Only allow known-safe fields. Exclude script-sample entirely.
  // Do not log original-policy (may be large/contain sensitive info).
  // For URL fields (blocked-uri, document-uri, referrer), only the origin
  // of HTTP/HTTPS URLs is retained. Non-HTTP(S) schemes become "non-http-uri".
  // Unparsable URLs become "invalid-uri".
  const sanitized: Record<string, unknown> = {};

  for (const key of ["blocked-uri", "document-uri", "referrer"] as const) {
    if (key in cspReport && typeof cspReport[key] === "string") {
      sanitized[key] = sanitizeUrl(cspReport[key]!);
      if (Object.keys(sanitized).length >= 20) break;
    }
  }

  for (const key of ["violated-directive", "disposition", "status-code"] as const) {
    if (key in cspReport) {
      const value = cspReport[key];
      if (typeof value === "string") {
        sanitized[key] = value.slice(0, 500);
      } else if (typeof value === "number") {
        sanitized[key] = value;
      }
    }
  }

  // Explicitly exclude: script-sample, original-policy, cookies, auth headers, tokens
  return sanitized;
}

function validateReportStructure(cspReport: unknown): cspReport is CspReport {
  if (!cspReport || typeof cspReport !== "object") return false;
  const report = cspReport as Record<string, unknown>;
  // Must have at least one of the core CSP report fields
  const hasCoreField =
    "blocked-uri" in report ||
    "violated-directive" in report ||
    "document-uri" in report;
  return hasCoreField;
}

function parseMediaType(contentType: string): string {
  // Parse media type per RFC 7231: type/subtype; parameters
  const semiColonIndex = contentType.indexOf(";");
  const mediaType = (semiColonIndex >= 0 ? contentType.slice(0, semiColonIndex) : contentType).trim().toLowerCase();
  return mediaType;
}

function isAllowedContentType(contentType: string): boolean {
  const mediaType = parseMediaType(contentType);
  return (
    mediaType === "application/csp-report" ||
    mediaType === "application/json" ||
    mediaType === "application/reports+json"
  );
}

function processReport(report: unknown): Record<string, unknown> | null {
  // Validate CSP report structure.
  if (!validateReportStructure(report)) {
    return null;
  }

  // Sanitize: only keep allowed fields, exclude sensitive data.
  const sanitized = sanitizeReport(report);
  if (!sanitized) {
    return null;
  }

  return sanitized;
}

export async function POST(request: NextRequest) {
  // Identify client by IP for rate limiting.
  const clientIp = getClientIp(request);
  const rateLimitKey = `csp-report:${clientIp}`;

  if (!checkRateLimit(rateLimitKey)) {
    return new NextResponse("Rate limited", { status: 429 });
  }

  // Validate content type before reading body.
  // Parse media type correctly per RFC 7231.
  const contentType = request.headers.get("content-type") ?? "";
  if (!isAllowedContentType(contentType)) {
    return new NextResponse("Invalid content type", { status: 415 });
  }

  // Enforce request size limit by streaming with a limit.
  // Do not call request.text() before enforcing the limit.
  let totalSize = 0;
  let bodyText = "";
  let reader: ReadableStreamDefaultReader<Uint8Array<ArrayBufferLike>> | null = null;
  try {
    reader = request.body?.getReader() ?? null;
    if (!reader) {
      return new NextResponse("Request body not readable", { status: 400 });
    }
    const decoder = new TextDecoder();
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      totalSize += value.length;
      if (totalSize > MAX_BODY_SIZE) {
        // Explicitly cancel the stream to prevent further consumption.
        // Cancellation failures must not prevent returning 413.
        try {
          await reader.cancel();
        } catch {
          // Ignore cancellation errors; size limit was exceeded.
        }
        return new NextResponse("Report too large", { status: 413 });
      }
      bodyText += decoder.decode(value, { stream: true });
    }
    bodyText += decoder.decode(); // flush
  } catch {
    // Cancellation failures must not escape the handler.
    if (reader) {
      try {
        await reader.cancel();
      } catch {
        // Ignore cancellation errors.
      }
    }
    return new NextResponse("Failed to read request body", { status: 400 });
  }

  // Parse JSON.
  let parsed: unknown;
  try {
    parsed = JSON.parse(bodyText);
  } catch {
    return new NextResponse("Invalid JSON", { status: 400 });
  }

  // Handle different report formats based on content type.
  const mediaType = parseMediaType(contentType);
  const reportsToProcess: unknown[] = [];

  if (mediaType === "application/reports+json") {
    // Reporting API v1: array of report objects with type, url, body, age
    if (!Array.isArray(parsed)) {
      return new NextResponse("Invalid reports+json structure: must be an array", { status: 400 });
    }
    // Enforce maximum reports per request for Reporting API arrays.
    if (parsed.length > MAX_REPORTS_PER_REQUEST) {
      return new NextResponse("Too many reports in array", { status: 413 });
    }
    for (const entry of parsed) {
      if (!entry || typeof entry !== "object") {
        return new NextResponse("Invalid reports+json entry: must be an object", { status: 400 });
      }
      const entryObj = entry as Record<string, unknown>;
      if (entryObj.type !== "csp-violation") {
        // Only process CSP violation reports; skip other types
        continue;
      }
      const body = entryObj.body;
      if (body === null || typeof body !== "object" || Array.isArray(body)) {
        return new NextResponse("Invalid reports+json body: must be an object", { status: 400 });
      }
      reportsToProcess.push(body);
    }
  } else {
    // application/csp-report or application/json: single report object
    // Reject null, primitive, and array top-level JSON values.
    if (parsed === null || typeof parsed !== "object" || Array.isArray(parsed)) {
      return new NextResponse("Invalid JSON structure: must be an object", { status: 400 });
    }

    // Validate optional csp-report wrapper.
    const reportObj = parsed as Record<string, unknown>;
    let cspReport: unknown = reportObj;
    if ("csp-report" in reportObj) {
      const wrapper = reportObj["csp-report"];
      if (wrapper === null || typeof wrapper !== "object" || Array.isArray(wrapper)) {
        return new NextResponse("Invalid csp-report wrapper: must be an object", { status: 400 });
      }
      cspReport = wrapper;
    }
    reportsToProcess.push(cspReport);
  }

  if (reportsToProcess.length === 0) {
    return new NextResponse("No valid CSP reports to process", { status: 400 });
  }

  // Enforce maximum reports per request.
  if (reportsToProcess.length > MAX_REPORTS_PER_REQUEST) {
    return new NextResponse("Too many reports", { status: 413 });
  }

  // Process and log each report.
  for (const report of reportsToProcess) {
    const sanitized = processReport(report);
    if (!sanitized) {
      return new NextResponse("Invalid report structure", { status: 400 });
    }

    // Log sanitized report (no sensitive data, no client IP).
    console.warn(
      "CSP Violation:",
      JSON.stringify({
        ...sanitized,
      })
    );
  }

  return NextResponse.json({ ok: true });
}