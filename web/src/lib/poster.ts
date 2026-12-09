/** The poster value as a web link, or null when it's missing, "NA" or just a file name (not a link). */
export function posterUrl(raw: string | null | undefined): string | null {
  const v = (raw ?? "").trim();
  if (!v || v.toUpperCase() === "NA") return null;
  return /^https?:\/\/\S+$/i.test(v) ? v : null;
}

/** A poster value that isn't a link (e.g. "CP session4.jpeg" from the sheet), to show as plain text; null otherwise. */
export function posterFileName(raw: string | null | undefined): string | null {
  const v = (raw ?? "").trim();
  if (!v || v.toUpperCase() === "NA" || posterUrl(v)) return null;
  return v;
}
