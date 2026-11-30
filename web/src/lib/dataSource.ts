// Who may switch the data source (Admin → Source). Migration 0048: the list lives
// in `data_source_admins`; the database refuses a mode change by anyone else.
import type { SupabaseClient } from "@supabase/supabase-js";

export type DataSourceAdmin = { email: string; display_name: string; added_at: string };

export const MODE_LABEL: Record<"sheet" | "ui", string> = { sheet: "Google Sheet", ui: "This app (UI)" };

/** "A" · "A and B" · "A, B and C" (same wording as data_source_admin_names() in 0048). */
export function namesSentence(names: string[]): string {
  const n = names.map((x) => x.trim()).filter(Boolean);
  if (n.length === 0) return "the data-source admins";
  if (n.length === 1) return n[0];
  return `${n.slice(0, -1).join(", ")} and ${n[n.length - 1]}`;
}

export function onlyLine(names: string[]): string {
  return `Only ${namesSentence(names)} can change the data source.`;
}

/** The list (oldest first) and whether the signed-in user is on it. */
export async function loadDataSourceAccess(supabase: SupabaseClient) {
  const [list, can] = await Promise.all([
    supabase.from("data_source_admins").select("email, display_name, added_at").order("added_at").order("display_name"),
    supabase.rpc("can_change_data_source"),
  ]);
  const admins = (list.data ?? []) as DataSourceAdmin[];
  return {
    admins,
    names: admins.map((a) => a.display_name),
    canChange: can.data === true,
    loadError: list.error?.message ?? can.error?.message ?? null,
  };
}
