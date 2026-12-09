"use client";

import { useEffect, useRef, useState } from "react";
import { posterUrl } from "@/lib/poster";

/** Copy text; falls back to a hidden textarea + execCommand where the Clipboard API is missing (http, older phones). */
async function copyText(text: string): Promise<boolean> {
  if (navigator.clipboard?.writeText && window.isSecureContext) {
    try {
      await navigator.clipboard.writeText(text);
      return true;
    } catch {
      /* fall through to the fallback */
    }
  }
  const ta = document.createElement("textarea");
  ta.value = text;
  ta.setAttribute("readonly", "");
  ta.style.position = "fixed";
  ta.style.top = "0";
  ta.style.left = "0";
  ta.style.opacity = "0";
  ta.style.fontSize = "16px"; // stops iOS zooming in
  document.body.appendChild(ta);
  ta.focus();
  ta.select();
  ta.setSelectionRange(0, text.length); // iOS ignores select() alone
  let ok = false;
  try {
    ok = document.execCommand("copy");
  } catch {
    ok = false;
  }
  document.body.removeChild(ta);
  return ok;
}

/** "View poster" + "Copy message" at the top of a post's message block (staff and admin post page). */
export function MessageActions({ message, poster }: { message: string; poster: string | null }) {
  const link = posterUrl(poster);
  const [state, setState] = useState<"idle" | "copied" | "failed">("idle");
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  useEffect(() => () => { if (timer.current) clearTimeout(timer.current); }, []);

  if (!link && !message) return null;

  async function onCopy() {
    const ok = await copyText(message);
    setState(ok ? "copied" : "failed");
    if (timer.current) clearTimeout(timer.current);
    timer.current = setTimeout(() => setState("idle"), 2000);
  }

  return (
    <div className="mb-3 flex flex-wrap items-center gap-2">
      {link && (
        <a
          href={link}
          target="_blank"
          rel="noopener noreferrer"
          className="inline-flex min-h-11 items-center gap-1.5 rounded-full bg-accent px-5 py-2.5 font-ui text-sm font-semibold text-white shadow-[var(--shadow-glow)] transition-all hover:-translate-y-0.5 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent"
        >
          View poster <span aria-hidden="true">↗</span>
          <span className="sr-only">(opens in a new tab)</span>
        </a>
      )}
      {message && (
        <button
          type="button"
          onClick={onCopy}
          className="inline-flex min-h-11 items-center rounded-full border border-line bg-surface px-5 py-2.5 font-ui text-sm font-semibold text-ink transition-colors hover:border-accent hover:text-accent focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent"
        >
          {state === "copied" ? "Copied ✓" : state === "failed" ? "Couldn't copy — select the text" : "Copy message"}
        </button>
      )}
      <span className="sr-only" aria-live="polite">
        {state === "copied" ? "Message copied" : state === "failed" ? "Couldn't copy the message" : ""}
      </span>
    </div>
  );
}
