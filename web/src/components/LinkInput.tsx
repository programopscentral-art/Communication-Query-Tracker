"use client";

import { useState } from "react";
import { isLinkOrNA, sameLink, LINK_MESSAGE } from "@/lib/links";

/** A link field (PB-10). A new or changed value must be empty, NA / N/A, or start with http:// or https://;
 *  the browser blocks the submit and shows the message under the field. A value that was already stored
 *  (e.g. "Diwali event photos" from the sheet) is accepted as long as it isn't changed. */
export function LinkInput({
  name,
  defaultValue,
  placeholder,
  disabled,
}: {
  name: string;
  defaultValue?: string | null;
  placeholder?: string;
  disabled?: boolean;
}) {
  const initial = defaultValue ?? "";
  const [value, setValue] = useState(initial);
  const [touched, setTouched] = useState(false);
  const bad = !sameLink(value, initial) && !isLinkOrNA(value);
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
        aria-invalid={bad && touched ? true : undefined}
        aria-describedby={bad && touched ? msgId : undefined}
        onChange={(e) => {
          setValue(e.target.value);
          e.target.setCustomValidity(!sameLink(e.target.value, initial) && !isLinkOrNA(e.target.value) ? LINK_MESSAGE : "");
        }}
        onBlur={() => setTouched(true)}
        onInvalid={() => setTouched(true)}
        className={`filter-input w-full ${bad && touched ? "border-danger" : ""}`}
      />
      {bad && touched && (
        <span id={msgId} className="mt-1 block font-ui text-xs text-danger">
          {LINK_MESSAGE}
        </span>
      )}
    </>
  );
}
