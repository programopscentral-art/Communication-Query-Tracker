"use client";

import type { FormEvent } from "react";
import { istInputToUTC } from "@/lib/myPosts";
import { isTooSoon, PUBLISH_TOO_SOON } from "@/lib/postLock";

/** Publish time (IST) for single edit and Edit all (PB-02, 0064): a CHANGED time must be at least 30 minutes
 *  away — the browser says so before submitting. The server and the database refuse it too. */
export function PublishAtInput({ name = "publish_at", defaultValue, className = "filter-input w-full" }: {
  name?: string; defaultValue: string; className?: string;
}) {
  const check = (e: FormEvent<HTMLInputElement>) => {
    const el = e.currentTarget;
    const v = el.value;
    el.setCustomValidity(v && v !== defaultValue && isTooSoon(istInputToUTC(v)) ? PUBLISH_TOO_SOON : "");
  };
  return <input type="datetime-local" name={name} defaultValue={defaultValue} onInput={check} onBlur={check} className={className} />;
}
