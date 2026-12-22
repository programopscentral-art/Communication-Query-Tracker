"use client";

import { useState } from "react";
import { isLinkOrNA, sameLink, LINK_MESSAGE } from "@/lib/links";

/** A link field (PB-10). A new or changed value must be empty, NA / N/A, or start with http:// or https://;
 *  the browser blocks the submit and shows the message under the field. A value that was already stored
 *  (e.g. "Diwali event photos" from the sheet) is accepted as long as it isn't changed — unless `strict`
 *  (the staff report Submit, PB-09: every link must be valid). `showError` shows the message right away
 *  (set by the form after a Submit attempt). */
export function LinkInput({
  name,
  defaultValue,
  placeholder,
  disabled,
  strict,
  showError,
  openable,
}: {
  name: string;
  defaultValue?: string | null;
  placeholder?: string;
  disabled?: boolean;
  strict?: boolean;
  showError?: boolean;
  /** Show an "Open ↗" button (new tab) while the field holds an http(s) link — event report links. */
  openable?: boolean;
}) {
  const initial = defaultValue ?? "";
  const [value, setValue] = useState(initial);
  const [touched, setTouched] = useState(false);
  const isBad = (v: string) => (strict || !sameLink(v, initial)) && !isLinkOrNA(v);
  const bad = isBad(value);
  const show = bad && (touched || !!showError);
  const msgId = `${name}-link-msg`;
  const href = value.trim();
  const canOpen = openable && /^https?:\/\/\S+$/i.test(href);
  return (
    <>
      <span className="flex items-center gap-2">
      <input
        name={name}
        value={value}
        disabled={disabled}
        placeholder={placeholder}
        inputMode="url"
        autoComplete="off"
        aria-invalid={show ? true : undefined}
        aria-describedby={show ? msgId : undefined}
        onChange={(e) => {
          setValue(e.target.value);
          e.target.setCustomValidity(isBad(e.target.value) ? LINK_MESSAGE : "");
        }}
        onBlur={() => setTouched(true)}
        onInvalid={() => setTouched(true)}
        className={`filter-input w-full min-w-0 ${show ? "border-danger" : ""}`}
      />
      {canOpen && (
        <a
          href={href}
          target="_blank"
          rel="noopener noreferrer"
          title={href}
          className="shrink-0 rounded-full border border-line px-3 py-2 font-ui text-xs font-semibold text-accent hover:border-accent"
        >
          Open ↗
        </a>
      )}
      </span>
      {show && (
        <span id={msgId} className="mt-1 block font-ui text-xs text-danger">
          {LINK_MESSAGE}
        </span>
      )}
    </>
  );
}
