"use client";

import type { FormEvent } from "react";
import { istInputToUTC } from "@/lib/myPosts";
import { isTooSoon, PUBLISH_TOO_SOON } from "@/lib/postLock";

/** Publish time (IST) for single edit and Edit all (0073): a CHANGED time must be at least 30 minutes away, and a
 *  time that is set can't be cleared — the browser says so before submitting. The server and the database refuse it too. */
export function PublishAtInput({ name = "publish_at", defaultValue, className = "filter-input w-full" }: {
  name?: string; defaultValue: string; className?: string;
}) {
  const check = (e: FormEvent<HTMLInputElement>) => {
    const el = e.currentTarget;
    const v = el.value;
    const changed = v !== defaultValue;
    el.setCustomValidity(changed && (!v || isTooSoon(istInputToUTC(v))) ? PUBLISH_TOO_SOON : "");
  };
  return (
    <input
      type="datetime-local"
      name={name}
      defaultValue={defaultValue}
      required={!!defaultValue}
      onInput={check}
      onBlur={check}
      className={className}
    />
  );
}
