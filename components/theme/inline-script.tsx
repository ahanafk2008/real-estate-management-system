/**
 * Inline script that must run during HTML parsing on hard navigations
 * (before first paint), but must not become a live `<script>` element when
 * React renders it on the client.
 *
 * React 19 logs "Encountered a script tag while rendering React component"
 * for typeless scripts; rendering with `type="text/plain"` on the client and
 * `suppressHydrationWarning` avoids both the warning and hydration mismatch,
 * while the server-rendered `type="text/javascript"` keeps the script
 * executable in the initial HTML. This is the pattern recommended by the
 * Next.js guide "Preventing flash before hydration".
 */
export function InlineScript({ html }: { html: string }) {
  return (
    <script
      type={typeof window === "undefined" ? "text/javascript" : "text/plain"}
      suppressHydrationWarning
      dangerouslySetInnerHTML={{ __html: html }}
    />
  );
}
