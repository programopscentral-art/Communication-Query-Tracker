"use server";

// Admin → Lists (0054): rename / hide / delete universities and batches. Full admins
// only — the database functions check again (is_admin()) and write History.
import { revalidatePath } from "next/cache";
import { createClient } from "@/lib/supabase/server";
import { requireAdmin, isFullAdmin, READ_ONLY_MESSAGE } from "@/lib/auth";

export type ListsState = { error?: string; message?: string; at?: number };

const s = (fd: FormData, k: string) => String(fd.get(k) ?? "").trim();
const done = (message: string): ListsState => ({ message, at: Date.now() });
const fail = (error: string): ListsState => ({ error, at: Date.now() });
const isUuid = (v: string) => /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(v);

async function fullAdminClient() {
  if (!isFullAdmin(await requireAdmin())) return null;
  return createClient();
}
function refresh() {
  revalidatePath("/", "layout"); // names appear on almost every page
}
// The database's own messages are written for people ("… is still in use (…). Hide it instead.").
const dbMessage = (e: { message: string }) => e.message.replace(/^.*?ERROR:\s*/, "");

export async function renameUniversity(_p: ListsState, fd: FormData): Promise<ListsState> {
  const supabase = await fullAdminClient();
  if (!supabase) return fail(READ_ONLY_MESSAGE);
  const id = s(fd, "id"), name = s(fd, "name");
  if (!isUuid(id)) return fail("Unknown university.");
  const { data, error } = await supabase.rpc("rename_university", { p_id: id, p_name: name });
  if (error) return fail(dbMessage(error));
  const r = data as { from: string; to: string; changed: boolean };
  if (!r.changed) return done("Nothing to change.");
  refresh();
  return done(`Renamed “${r.from}” → “${r.to}”. The old name stays as an alias, so the sheet syncs still match it.`);
}

export async function setUniversityHidden(_p: ListsState, fd: FormData): Promise<ListsState> {
  const supabase = await fullAdminClient();
  if (!supabase) return fail(READ_ONLY_MESSAGE);
  const id = s(fd, "id"), hide = s(fd, "hidden") === "true";
  if (!isUuid(id)) return fail("Unknown university.");
  const { error } = await supabase.rpc("set_university_hidden", { p_id: id, p_hidden: hide });
  if (error) return fail(dbMessage(error));
  refresh();
  return done(hide ? "Hidden from the pickers. Its boards, syncs and data keep working." : "Shown in the pickers again.");
}

export async function deleteUniversity(_p: ListsState, fd: FormData): Promise<ListsState> {
  const supabase = await fullAdminClient();
  if (!supabase) return fail(READ_ONLY_MESSAGE);
  const id = s(fd, "id");
  if (!isUuid(id)) return fail("Unknown university.");
  if (s(fd, "confirm") !== "on") return fail("Tick the box to confirm the delete.");
  const { error } = await supabase.rpc("delete_university", { p_id: id });
  if (error) return fail(dbMessage(error));
  refresh();
  return done("University deleted (recorded in History).");
}

export async function renameBatch(_p: ListsState, fd: FormData): Promise<ListsState> {
  const supabase = await fullAdminClient();
  if (!supabase) return fail(READ_ONLY_MESSAGE);
  const { data, error } = await supabase.rpc("rename_batch", { p_old: s(fd, "value"), p_new: s(fd, "name") });
  if (error) return fail(dbMessage(error));
  const r = data as { from: string; to: string; changed: boolean; posts?: number; events?: number };
  if (!r.changed) return done("Nothing to change.");
  refresh();
  return done(`Renamed batch “${r.from}” → “${r.to}” on ${r.posts ?? 0} posts and ${r.events ?? 0} events (archived included). The old name stays as an alias for the sheet syncs.`);
}

export async function setBatchHidden(_p: ListsState, fd: FormData): Promise<ListsState> {
  const supabase = await fullAdminClient();
  if (!supabase) return fail(READ_ONLY_MESSAGE);
  const hide = s(fd, "hidden") === "true";
  const { error } = await supabase.rpc("set_batch_hidden", { p_value: s(fd, "value"), p_hidden: hide });
  if (error) return fail(dbMessage(error));
  refresh();
  return done(hide ? "Batch hidden from the pickers. Posts and events keep it." : "Batch shown in the pickers again.");
}

export async function deleteBatch(_p: ListsState, fd: FormData): Promise<ListsState> {
  const supabase = await fullAdminClient();
  if (!supabase) return fail(READ_ONLY_MESSAGE);
  if (s(fd, "confirm") !== "on") return fail("Tick the box to confirm the delete.");
  const { error } = await supabase.rpc("delete_batch", { p_value: s(fd, "value") });
  if (error) return fail(dbMessage(error));
  refresh();
  return done("Batch deleted (recorded in History).");
}
