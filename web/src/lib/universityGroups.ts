import "server-only";
import type { SupabaseClient } from "@supabase/supabase-js";
import type { PickGroup } from "@/lib/groupPick";

// University groups (0069): read helpers for the pickers and Admin → Lists. Row rules decide who reads
// (full + read-only admins) and hide concealed members; writes go through the database functions.

type MemberRow = { group_id: string; university_id: string };

async function allMembers(supabase: SupabaseClient): Promise<{ rows: MemberRow[]; error?: string }> {
  const rows: MemberRow[] = [];
  for (let from = 0; ; from += 1000) {
    const { data, error } = await supabase
      .from("university_group_members")
      .select("group_id, university_id")
      .order("group_id")
      .order("university_id")
      .range(from, from + 999);
    if (error) return { rows, error: error.message };
    rows.push(...((data ?? []) as MemberRow[]));
    if (!data || data.length < 1000) break;
  }
  return { rows };
}

/**
 * Groups for the Universities box: only members that are in the picker (`optionIds` = non-hidden
 * universities the form lists), so hidden / concealed members are never selected. Groups left with no
 * selectable member are not shown. Sorted by name.
 */
export async function loadPickerGroups(supabase: SupabaseClient, optionIds: string[]): Promise<PickGroup[]> {
  const [{ data: groups, error }, members] = await Promise.all([
    supabase.from("university_groups").select("id, name").order("name"),
    allMembers(supabase),
  ]);
  if (error || members.error) return []; // the picker still works without groups
  const allowed = new Set(optionIds);
  const by = new Map<string, string[]>();
  for (const m of members.rows) if (allowed.has(m.university_id)) by.set(m.group_id, [...(by.get(m.group_id) ?? []), m.university_id]);
  return (groups ?? [])
    .map((g) => ({ id: g.id as string, name: g.name as string, members: by.get(g.id as string) ?? [] }))
    .filter((g) => g.members.length > 0);
}

export type ListGroup = {
  id: string;
  name: string;
  /** Members the admin can see, by name; `hidden` ones are left out of selections. */
  members: { id: string; name: string; hidden: boolean }[];
  createdBy: string | null;
  createdAt: string;
  updatedBy: string | null;
  updatedAt: string;
};

/** Groups for Admin → Lists, with member names and who created / last edited them. */
export async function loadListGroups(
  supabase: SupabaseClient,
  universities: { id: string; name: string; hidden: boolean }[],
): Promise<{ groups: ListGroup[]; error?: string }> {
  const [{ data: groups, error }, members] = await Promise.all([
    supabase.from("university_groups").select("id, name, created_by, created_at, updated_by, updated_at").order("name"),
    allMembers(supabase),
  ]);
  if (error || members.error) return { groups: [], error: error?.message ?? members.error };
  const uni = new Map(universities.map((u) => [u.id, u]));
  const people = [...new Set((groups ?? []).flatMap((g) => [g.created_by, g.updated_by]).filter((x): x is string => !!x))];
  const names = new Map<string, string>();
  if (people.length) {
    const { data } = await supabase.from("app_users").select("id, full_name, email").in("id", people);
    for (const p of data ?? []) names.set(p.id as string, (p.full_name as string | null) || (p.email as string | null) || "");
  }
  const by = new Map<string, ListGroup["members"]>();
  for (const m of members.rows) {
    const u = uni.get(m.university_id);
    if (u) by.set(m.group_id, [...(by.get(m.group_id) ?? []), { id: u.id, name: u.name, hidden: u.hidden }]);
  }
  return {
    groups: (groups ?? []).map((g) => ({
      id: g.id as string,
      name: g.name as string,
      members: (by.get(g.id as string) ?? []).sort((a, b) => a.name.localeCompare(b.name)),
      createdBy: g.created_by ? names.get(g.created_by as string) ?? null : null,
      createdAt: g.created_at as string,
      updatedBy: g.updated_by ? names.get(g.updated_by as string) ?? null : null,
      updatedAt: g.updated_at as string,
    })),
  };
}
