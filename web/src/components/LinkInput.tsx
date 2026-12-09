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
}: {
  name: string;
  defaultValue?: string | null;
  placeholder?: string;
  disabled?: boolean;
  strict?: boolean;
  showError?: boolean;
}) {
  const initial = defaultValue ?? "";
  const [value, setValue] = useState(initial);
  const [touched, setTouched] = useState(false);
  const isBad = (v: string) => (strict || !sameLink(v, initial)) && !isLinkOrNA(v);
  const bad = isBad(value);
  const show = bad && (touched || !!showError);
  const msgId = `${name}-link-msg`;
  return (
    <>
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
        className={`filter-input w-full ${show ? "border-danger" : ""}`}
      />
      {show && (
        <span id={msgId} className="mt-1 block font-ui text-xs text-danger">
          {LINK_MESSAGE}
        </span>
      )}
    </>
  );
}
