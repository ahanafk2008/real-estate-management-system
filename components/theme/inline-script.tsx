/**
 * Inline script that must run synchronously during HTML parsing, before the
 * first paint (used for theme initialization so the user never sees a flash of
 * the wrong theme).
 *
 * It is intended to be rendered at the document/layout level (the root
 * layout's `<head>`), not inside the body component tree. Placing a `<script>`
 * inside a rendered component body makes React 19 warn with "Encountered a
 * script tag while rendering React component" during client re-materialization.
 * At the `<head>` level, Next.js keeps the script as static SSR markup that the
 * browser executes on parse, and React 19 never warns about it.
 */
export function InlineScript({ html }: { html: string }) {
  return <script dangerouslySetInnerHTML={{ __html: html }} />;
}
