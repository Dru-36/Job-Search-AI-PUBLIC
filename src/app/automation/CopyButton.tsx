"use client";

import { useState } from "react";

export function CopyButton({ text, label = "Copy", name }: { text: string; label?: string; /** What is copied, for screen readers when several buttons say "Copy". */ name?: string }) {
  const [done, setDone] = useState(false);
  return (
    <button
      type="button"
      className="sm"
      aria-label={name && !done ? `${label} ${name}` : undefined}
      onClick={async () => {
        try {
          await navigator.clipboard.writeText(text);
          setDone(true);
          setTimeout(() => setDone(false), 1500);
        } catch {
          window.prompt("Copy this:", text);
        }
      }}
    >
      {done ? "Copied" : label}
    </button>
  );
}
