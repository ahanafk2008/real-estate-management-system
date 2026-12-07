"use client";

/**
 * Inline script that must run synchronously during HTML parsing, before the
 * first paint (used for theme initialization so the user never sees a flash of
 * the wrong theme).
 *
 * It is intended to be rendered at the document/layout level (the root
 * layout's `<head>`), not inside the body component tree.
 *
 * React 19 (as bundled by Next.js 16) warns with "Encountered a script tag
 * while rendering React component" whenever a client render produces a `<script>`
 * element without a non-JS MIME `type`. Per the Next.js 16 guide
 * "Preventing flash before hydration", the helper renders
 * `type="text/javascript"` on the server (so the browser still executes the
 * script during HTML parsing, before first paint) and `type="text/plain"` on
 * the client (so React never treats it as an executable script tag and stays
 * silent); `suppressHydrationWarning` accepts the intentional attribute
 * mismatch between the server HTML and the client render.
 */
export function InlineScript({ html, nonce }: { html: string; nonce?: string }) {
  return (
    <script
      nonce={nonce}
      type={typeof window === "undefined" ? "text/javascript" : "text/plain"}
      suppressHydrationWarning
      dangerouslySetInnerHTML={{ __html: html }}
    />
  );
}
