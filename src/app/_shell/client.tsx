"use client";

import { useEffect, useState, type ButtonHTMLAttributes } from "react";
import { useFormStatus } from "react-dom";

export type ButtonVariant = "primary" | "secondary" | "danger" | "ghost";

/**
 * Submit button that shows a spinner while its form's server action runs.
 * Only the button that was clicked shows the spinner; every submit button in the form is disabled while pending.
 */
export function SubmitButton({
  children, variant = "secondary", pendingLabel, size, block, className, onClick, ...rest
}: ButtonHTMLAttributes<HTMLButtonElement> & { variant?: ButtonVariant; pendingLabel?: string; size?: "sm" | "lg"; block?: boolean }) {
  const { pending } = useFormStatus();
  const [clicked, setClicked] = useState(false);
  useEffect(() => {
    if (!pending) setClicked(false);
  }, [pending]);
  const cls = [variant !== "secondary" ? variant : "", size ?? "", block ? "block" : "", className ?? ""].filter(Boolean).join(" ");
  const busy = pending && clicked;
  return (
    <button
      type="submit"
      {...rest}
      className={cls || undefined}
      disabled={rest.disabled || pending}
      aria-busy={busy || undefined}
      onClick={(e) => { setClicked(true); onClick?.(e); }}
    >
      {busy && <span className="btn-spinner" aria-hidden="true" />}
      {busy && pendingLabel ? pendingLabel : children}
    </button>
  );
}
