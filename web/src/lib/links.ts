// PB-10: one rule for every link field typed in the app (+ New poster link, event report links).
// Accepted: empty, "NA" / "N/A" (any case), or a link starting with http:// or https:// with no spaces.
// The database checks the same rule (migration 0067, `link_value_ok`) for new and changed values only;
// values already stored are left as they are, and the sheet syncs (service role) are not checked.

export const LINK_MESSAGE = "Enter a link starting with http:// or https://";

export function isLinkOrNA(v: string | null | undefined): boolean {
  const t = (v ?? "").trim();
  if (!t) return true;
  const u = t.toUpperCase();
  if (u === "NA" || u === "N/A") return true;
  return /^https?:\/\/[^\s]+$/i.test(t);
}

/** The same value after trimming (what the server saves), for "did this field change?" checks. */
export const sameLink = (a: string | null | undefined, b: string | null | undefined) =>
  (a ?? "").trim() === (b ?? "").trim();
