"use client";

import { cloneElement, forwardRef, isValidElement, useId } from "react";
import { cn } from "@/utils/format";

const baseField =
  "w-full rounded-[7px] border border-edge bg-surface px-3 text-[13px] text-foreground placeholder:text-subtle focus:border-accent focus:outline-none focus:ring-1 focus:ring-accent disabled:cursor-not-allowed disabled:bg-surface-muted disabled:text-muted";

export const Input = forwardRef<HTMLInputElement, React.InputHTMLAttributes<HTMLInputElement>>(
  function Input({ className, ...props }, ref) {
    return <input ref={ref} className={cn(baseField, "h-9", className)} {...props} />;
  }
);

export const Textarea = forwardRef<
  HTMLTextAreaElement,
  React.TextareaHTMLAttributes<HTMLTextAreaElement>
>(function Textarea({ className, ...props }, ref) {
  return <textarea ref={ref} className={cn(baseField, "min-h-[84px] py-2", className)} {...props} />;
});

export const Select = forwardRef<HTMLSelectElement, React.SelectHTMLAttributes<HTMLSelectElement>>(
  function Select({ className, children, ...props }, ref) {
    return (
      <select ref={ref} className={cn(baseField, "h-9 pr-8", className)} {...props}>
        {children}
      </select>
    );
  }
);

/** Host tags a `<label for>` may legally point at (the HTML labelable set). */
const LABELABLE_HOST_TAGS = new Set([
  "button",
  "input",
  "meter",
  "output",
  "progress",
  "select",
  "textarea",
]);

export function Field({
  label,
  htmlFor,
  hint,
  error,
  errorId,
  children,
  className,
}: {
  label?: string;
  htmlFor?: string;
  hint?: string;
  error?: string | null;
  /**
   * Optional id for the error paragraph, so a caller can point the control's
   * `aria-describedby` at the message it belongs to (Record Payment amount
   * validation, D-5). Callers that do not pass it keep the previous markup
   * exactly — the paragraph renders without an id.
   */
  errorId?: string;
  children: React.ReactNode;
  className?: string;
}) {
  const generatedId = useId();
  const child = isValidElement(children)
    ? (children as React.ReactElement<{ id?: string }>)
    : null;
  const childId = child && typeof child.props.id === "string" ? child.props.id : undefined;
  /* The label and its control must resolve to one id. A caller may supply
     `htmlFor` (plus the matching child `id`, the CustomerForm pattern), or
     rely on this component to generate one: the generated id is attached to a
     single labelable control child via cloneElement so `htmlFor` never dangles.
     Non-labelable wrappers (e.g. a positioning <div>) and non-element children
     cannot carry the association — for those the label omits `htmlFor` instead
     of referencing an id that resolves to nothing. */
  const canAttachId =
    !!label &&
    !!child &&
    childId === undefined &&
    (typeof child.type !== "string" || LABELABLE_HOST_TAGS.has(child.type));
  const target = htmlFor ?? childId ?? (canAttachId ? generatedId : undefined);
  const control = canAttachId ? cloneElement(child, { id: target }) : children;
  return (
    <div className={cn("space-y-1.5", className)}>
      {label ? (
        <label
          htmlFor={target}
          className="block font-mono text-[10.5px] uppercase tracking-[0.6px] text-subtle"
        >
          {label}
        </label>
      ) : null}
      {control}
      {error ? <p id={errorId} className="text-xs text-danger">{error}</p> : hint ? <p className="text-xs text-muted">{hint}</p> : null}
    </div>
  );
}

/**
 * Inline submission-error banner. Pass `ref` when the caller moves focus to
 * the alert after a failed submission (Record Payment D-1): the paragraph
 * then gets tabIndex={-1} — programmatically focusable, never in the Tab
 * order — so focus lands on it and screen readers announce it. Callers
 * without a ref keep the previous, purely presentational behavior.
 */
export function ActionError({
  error,
  ref,
}: {
  error?: string | null;
  ref?: React.Ref<HTMLParagraphElement>;
}) {
  if (!error) return null;
  return (
    <p
      ref={ref}
      role="alert"
      tabIndex={ref ? -1 : undefined}
      className="rounded-md border border-brick/30 bg-brick-wash px-3 py-2 text-sm text-brick"
    >
      {error}
    </p>
  );
}
