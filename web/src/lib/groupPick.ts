// University groups (0069) in the Universities box of + New and New event — the pure selection rules,
// kept apart from the component so they can be tested.
//
// • A group's checkbox shows what is ticked: every member → ✓ ("all"), some → (–) ("some"), none → empty.
// • Click an empty or (–) group → tick all its members (missing ones added).
// • Click a ✓ group → untick its members, except ones ticked by hand and ones in another ticked group.
// • Ticked groups (in the order ticked) put their members at the top, under "GRIT · 18"; the rest follow
//   under "Other universities · N". A university in two ticked groups is shown once, under the first.
// • "All universities" works as before: ticks every university / clears everything.

export type PickGroup = { id: string; name: string; members: string[] };
export type PickState = {
  selected: Set<string>;
  /** Universities ticked by hand (kept when a group is unticked). */
  hand: Set<string>;
  /** Groups ticked from their checkbox, in the order ticked. */
  ticked: string[];
};
export type GroupMark = "all" | "some" | "none";

export const emptyPick = (): PickState => ({ selected: new Set(), hand: new Set(), ticked: [] });

export function groupMark(g: PickGroup, selected: Set<string>): GroupMark {
  if (g.members.length === 0) return "none";
  let n = 0;
  for (const m of g.members) if (selected.has(m)) n++;
  return n === 0 ? "none" : n === g.members.length ? "all" : "some";
}

/** A ticked group whose members were all unticked by hand is no longer "ticked" (its section goes). */
function prune(st: PickState, groups: PickGroup[]): PickState {
  const byId = new Map(groups.map((g) => [g.id, g]));
  return { ...st, ticked: st.ticked.filter((id) => byId.has(id) && groupMark(byId.get(id)!, st.selected) !== "none") };
}

export function clickGroup(st: PickState, g: PickGroup, groups: PickGroup[]): PickState {
  const selected = new Set(st.selected);
  if (groupMark(g, st.selected) === "all") {
    const ticked = st.ticked.filter((id) => id !== g.id);
    const keep = new Set<string>();
    for (const o of groups) if (ticked.includes(o.id)) for (const m of o.members) keep.add(m);
    for (const m of g.members) if (!st.hand.has(m) && !keep.has(m)) selected.delete(m);
    return prune({ selected, hand: st.hand, ticked }, groups);
  }
  for (const m of g.members) selected.add(m);
  const ticked = st.ticked.includes(g.id) ? st.ticked : [...st.ticked, g.id];
  return prune({ selected, hand: st.hand, ticked }, groups);
}

export function clickUniversity(st: PickState, id: string, groups: PickGroup[]): PickState {
  const selected = new Set(st.selected);
  const hand = new Set(st.hand);
  if (selected.has(id)) {
    selected.delete(id);
    hand.delete(id);
  } else {
    selected.add(id);
    hand.add(id);
  }
  return prune({ selected, hand, ticked: st.ticked }, groups);
}

export function clickAll(st: PickState, allIds: string[], groups: PickGroup[]): PickState {
  const allOn = allIds.length > 0 && allIds.every((id) => st.selected.has(id));
  if (allOn) return emptyPick();
  return prune({ selected: new Set(allIds), hand: st.hand, ticked: st.ticked }, groups);
}

export type PickSection<T> = { key: string; title: string | null; items: T[] };

/** The list in display order: ticked groups first, then everything else (no headings when no group is ticked). */
export function pickSections<T extends { value: string }>(opts: T[], groups: PickGroup[], ticked: string[]): PickSection<T>[] {
  if (ticked.length === 0) return [{ key: "all", title: null, items: opts }];
  const byId = new Map(groups.map((g) => [g.id, g]));
  const shown = new Set<string>();
  const out: PickSection<T>[] = [];
  for (const id of ticked) {
    const g = byId.get(id);
    if (!g) continue;
    const members = new Set(g.members);
    const items = opts.filter((o) => members.has(o.value) && !shown.has(o.value));
    items.forEach((o) => shown.add(o.value));
    out.push({ key: g.id, title: `${g.name} · ${g.members.length}`, items });
  }
  const rest = opts.filter((o) => !shown.has(o.value));
  out.push({ key: "other", title: `Other universities · ${rest.length}`, items: rest });
  return out;
}
