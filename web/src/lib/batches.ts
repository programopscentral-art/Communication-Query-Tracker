// Student batches a post targets (tasks.batches, text[]). "All" = every batch, incl. future ones.
// Empty / null = not specified (shown as "—").

export const ALL_BATCHES = "All";

/** Sheet cell → batches. "2025, 2026" → ["2025","2026"]; "All" (any case) → ["All"]; "" → []. */
export function parseBatches(cell: unknown): string[] {
  const parts = String(cell ?? "")
    .split(/[,;/&\n]+/)
    .map((p) => p.trim())
    .filter(Boolean);
  if (parts.some((p) => p.toLowerCase() === "all" || p.toLowerCase() === "all batches")) return [ALL_BATCHES];
  return [...new Set(parts)];
}

/** Form values (one `batches` input per choice) → stored value (null when none). */
export function batchesFromForm(values: FormDataEntryValue[]): string[] | null {
  const v = [...new Set(values.map((x) => String(x).trim()).filter(Boolean))];
  if (v.includes(ALL_BATCHES)) return [ALL_BATCHES];
  return v.length ? v : null;
}

/** Order-insensitive equality ([] and null are equal). */
export function sameBatches(a: readonly string[] | null | undefined, b: readonly string[] | null | undefined): boolean {
  const x = [...(a ?? [])].sort(), y = [...(b ?? [])].sort();
  return x.length === y.length && x.every((v, i) => v === y[i]);
}

/** Old batch names → their current name (ref_batch.aliases, kept when a batch is
 *  renamed on Admin → Lists, 0054), so the sheet syncs keep matching old names. */
export type BatchAliases = Map<string, string>;

export function translateBatches(list: string[], aliases: BatchAliases): string[] {
  if (!aliases.size || !list.length) return list;
  return [...new Set(list.map((b) => aliases.get(b.toLowerCase()) ?? b))];
}

// eslint-disable-next-line @typescript-eslint/no-explicit-any
export async function loadBatchAliases(supabase: { from: (t: string) => any }): Promise<BatchAliases> {
  const m: BatchAliases = new Map();
  const { data, error } = await supabase.from("ref_batch").select("value, aliases");
  if (error) return m; // before 0054 (no aliases column) — nothing to translate
  for (const r of (data ?? []) as { value: string; aliases: string[] | null }[]) for (const a of r.aliases ?? []) m.set(a.toLowerCase(), r.value);
  return m;
}

/** Batch names in display order: "2024, 2025, 2026" (numbers in numeric order), "All" left out, no duplicates. */
export function sortBatchNames(list: readonly string[]): string[] {
  return [...new Set(list.filter((x) => x && x !== ALL_BATCHES))].sort((a, b) => a.localeCompare(b, "en", { numeric: true }));
}

/** "All batches (2024, 2025, 2026)" · "2025, 2026" · "—". "All" is spelled out with `active` = the batches active in
 *  PingBoard right now (Admin → Lists, not hidden) — today's list, also for older posts / events. Display only:
 *  the stored value stays ["All"]. Without a list (or an empty one) it reads "All batches". */
export function formatBatches(b: readonly string[] | null | undefined, active?: readonly string[] | null): string {
  if (!b || b.length === 0) return "—";
  if (b.includes(ALL_BATCHES)) {
    const list = sortBatchNames(active ?? []);
    return list.length ? `All batches (${list.join(", ")})` : "All batches";
  }
  return [...b].sort().join(", ");
}

/** The batches active in PingBoard right now (ref_batch, not hidden), in display order. */
// eslint-disable-next-line @typescript-eslint/no-explicit-any
export async function loadActiveBatches(supabase: { from: (t: string) => any }): Promise<string[]> {
  const { data, error } = await supabase.from("ref_batch").select("value, hidden");
  if (error) return [];
  return sortBatchNames(((data ?? []) as { value: string; hidden: boolean | null }[]).filter((r) => !r.hidden).map((r) => r.value));
}
