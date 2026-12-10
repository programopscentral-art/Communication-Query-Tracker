// PB-05 (0065): a post can have several channels (tasks.channels). tasks.channel is the same list joined with ", "
// (kept by the database), so older screens, Teams cards and exports show every channel.

export const CHANNEL_JOIN = ", ";

/** 0070: a picker entry is ONE channel — names joined with "and", "&", "+" or "," are refused (the database
 *  trigger ref_channel_single_check uses the same rule and words). */
export const ONE_CHANNEL_MESSAGE = "Add one channel at a time — tick several channels instead.";
export function isCombinedChannelName(name: string): boolean {
  return /(\band\b|&|\+|,)/i.test(name);
}

/** The post's channels: the stored list, or (older rows / safety) the text split on "," or "+". */
export function postChannels(channels: string[] | null | undefined, channel?: string | null): string[] {
  if (channels && channels.length) return channels;
  return (channel ?? "").split(/\s*[,+]\s*/).map((x) => x.trim()).filter(Boolean);
}

/** "Student App, Student Whatsapp" — for display. */
export function formatChannels(channels: string[] | null | undefined, channel?: string | null): string {
  return postChannels(channels, channel).join(CHANNEL_JOIN);
}

/** The picker's checked values, de-duplicated, in the order given. Nothing chosen = null. */
export function channelsFromForm(values: FormDataEntryValue[]): string[] | null {
  const v = [...new Set(values.map((x) => String(x).trim()).filter(Boolean))];
  return v.length ? v : null;
}

/** Order-insensitive equality ([] and null are equal). */
export function sameChannels(a: readonly string[] | null | undefined, b: readonly string[] | null | undefined): boolean {
  const x = [...(a ?? [])].sort(), y = [...(b ?? [])].sort();
  return x.length === y.length && x.every((v, i) => v === y[i]);
}

/** The checklist exists only on posts created with + New after 0065 with 2+ channels (tasks.channel_checklist,
 *  set by the database on insert and never changed). Older posts with several channels have none. */
export function hasChecklist(channels: string[] | null | undefined, checklist: boolean | null | undefined): boolean {
  return !!checklist && (channels?.length ?? 0) > 1;
}

/** First channel (in the post's order) not ticked yet, or null when all are done / no checklist. */
export function firstMissingChannel(channels: string[] | null | undefined, checklist: boolean | null | undefined, ticked: Iterable<string>): string | null {
  if (!hasChecklist(channels, checklist)) return null;
  const done = new Set(ticked);
  return channels!.find((c) => !done.has(c)) ?? null;
}

/** "Tick Student App to mark Published." — the same words as the database. */
export function tickToPublishMessage(channel: string): string {
  return `Tick ${channel} to mark Published.`;
}
