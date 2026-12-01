"use server";

// Admin → Source: switching the data source and managing who may switch it (0048).
// Every check here is repeated by the database (RLS + triggers), so a forged
// request or a direct API call is refused the same way.
import { revalidatePath } from "next/cache";
import { createClient } from "@/lib/supabase/server";
import { requireAdmin, isFullAdmin, READ_ONLY_MESSAGE } from "@/lib/auth";
import { loadDataSourceAccess, onlyLine, MODE_LABEL } from "@/lib/dataSource";

export type DataSourceState = { error?: string; message?: string };

const s = (fd: FormData, k: string) => String(fd.get(k) ?? "").trim();

function refresh() {
  revalidatePath("/admin/data-source");
  revalidatePath("/admin/history");
  revalidatePath("/admin");
}

/** Switch between Google Sheet and This app (UI). Allow-listed full admins only. */
export async function setDataSourceMode(_prev: DataSourceState, fd: FormData): Promise<DataSourceState> {
  if (!isFullAdmin(await requireAdmin())) return { error: READ_ONLY_MESSAGE };
  const supabase = await createClient();
  const access = await loadDataSourceAccess(supabase);
  if (!access.canChange) return { error: onlyLine(access.names) };

  const mode = s(fd, "mode") === "ui" ? "ui" : "sheet";
  const { data, error } = await supabase.from("app_settings").update({ data_source_mode: mode }).eq("id", 1).select("data_source_mode");
  if (error) return { error: error.code === "42501" ? error.message : `Couldn't switch the data source: ${error.message}` };
  if (!data?.length) return { error: "Couldn't switch the data source — nothing was saved." };
  refresh();
  return { message: `Switched to ${MODE_LABEL[mode]}.` };
}

/** Set or move the go-live date (0051). Allow-listed full admins only; the database
 *  checks again, records it in History and re-applies the archive. */
export async function setGoLiveDate(_prev: DataSourceState, fd: FormData): Promise<DataSourceState> {
  if (!isFullAdmin(await requireAdmin())) return { error: READ_ONLY_MESSAGE };
  const supabase = await createClient();
  const access = await loadDataSourceAccess(supabase);
  if (!access.canChange) return { error: `Only ${access.names.length ? access.names.join(" and ") : "the data-source admins"} can change the go-live date.` };
  const raw = s(fd, "go_live_date");
  if (raw && !/^\d{4}-\d{2}-\d{2}$/.test(raw)) return { error: "Pick a date." };
  if (fd.get("confirm") !== "on") return { error: "Tick the box to confirm — this changes what every page shows." };
  const { data, error } = await supabase.from("app_settings").update({ go_live_date: raw || null }).eq("id", 1).select("go_live_date");
  if (error) {
    if (error.code === "42703") return { error: "The go-live setting isn't set up in the database yet." };
    return { error: error.code === "42501" ? error.message : `Couldn't save the go-live date: ${error.message}` };
  }
  if (!data?.length) return { error: "Couldn't save the go-live date — nothing was saved." };
  revalidatePath("/", "layout");
  return {
    message: raw
      ? `Go-live set to ${raw}. Posts and events dated before it are archived (Admin → Archive).`
      : "Go-live cleared — nothing is archived any more.",
  };
}

/** Add someone to the list. Only people on the list; only full admins can be added. */
export async function addDataSourceAdmin(_prev: DataSourceState, fd: FormData): Promise<DataSourceState> {
  const me = await requireAdmin();
  if (!isFullAdmin(me)) return { error: READ_ONLY_MESSAGE };
  const supabase = await createClient();
  const access = await loadDataSourceAccess(supabase);
  if (!access.canChange) return { error: `${onlyLine(access.names)} Only they can add or remove names.` };

  const email = s(fd, "email").toLowerCase();
  const name = s(fd, "display_name").replace(/\s+/g, " ");
  if (!/^[^\s@]+@[^\s@]+$/.test(email)) return { error: "Enter the person's email address." };
  if (!name || name.length > 80) return { error: "Enter the name to show (up to 80 characters)." };
  if (access.admins.some((a) => a.email === email)) return { error: `${email} is already on the list.` };

  const { data: target } = await supabase.from("app_users").select("role").ilike("email", email.replace(/[\\%_]/g, "\\$&")).maybeSingle();
  if (target?.role !== "admin") return { error: `${email} isn't a full admin who has signed in to PingBoard, so they can't be added.` };

  const { error } = await supabase.from("data_source_admins").insert({ email, display_name: name, added_by: me.id });
  if (error) {
    if (error.code === "23505") return { error: `${email} is already on the list.` };
    return { error: `Couldn't add ${name}: ${error.message}` };
  }
  refresh();
  return { message: `${name} can now change the data source.` };
}

/** Remove someone from the list. Only people on the list; never the last one. */
export async function removeDataSourceAdmin(_prev: DataSourceState, fd: FormData): Promise<DataSourceState> {
  if (!isFullAdmin(await requireAdmin())) return { error: READ_ONLY_MESSAGE };
  const supabase = await createClient();
  const access = await loadDataSourceAccess(supabase);
  if (!access.canChange) return { error: `${onlyLine(access.names)} Only they can add or remove names.` };

  const email = s(fd, "email").toLowerCase();
  const who = access.admins.find((a) => a.email === email);
  if (!who) return { error: "That person isn't on the list." };
  if (access.admins.length <= 1) return { error: "The list can never be empty — add someone else first." };

  const { data, error } = await supabase.from("data_source_admins").delete().eq("email", email).select("email");
  if (error) return { error: error.code === "23514" ? error.message : `Couldn't remove ${who.display_name}: ${error.message}` };
  if (!data?.length) return { error: `Couldn't remove ${who.display_name} — nothing was changed.` };
  refresh();
  return { message: `${who.display_name} can no longer change the data source.` };
}
