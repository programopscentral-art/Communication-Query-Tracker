"use server";

// My posts → Edit all / Delete for a post group (0062). Full admins only — checked here AND in the
// database functions edit_post_group / delete_post_group (which also lock the posts, write only pending
// ones, skip proofs / done posts / archived posts and write ONE History entry per action).

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { createClient } from "@/lib/supabase/server";
import { requireAdmin, isFullAdmin, READ_ONLY_MESSAGE } from "@/lib/auth";
import { batchesFromForm } from "@/lib/batches";
import { channelsFromForm } from "@/lib/channels";
import { isLinkOrNA, LINK_MESSAGE } from "@/lib/links";
import { GROUP_TEXT_FIELDS, buildGroupPatch, tabFor, type GroupFormValues } from "@/lib/myPosts";
import { isTooSoon, PUBLISH_TOO_SOON, NO_CHANNEL } from "@/lib/postLock";

export type GroupEditState = { error?: string };
export type GroupDeleteResult = { tone: "success" | "error"; title: string; detail?: string };

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function dbMessage(e: { code?: string; message?: string }, what: string): string {
  if (e.code === "42501") return READ_ONLY_MESSAGE;
  if (["22023", "P0002", "PB030", "PB031", "PB032"].includes(e.code ?? "")) return e.message ?? `Couldn't ${what}.`;
  return `Couldn't ${what}. Please try again.`;
}

/** Every editable field (0073); universities and team are not on the form and never sent. */
function formValues(fd: FormData): GroupFormValues {
  const v = Object.fromEntries(GROUP_TEXT_FIELDS.map((f) => [f, String(fd.get(f) ?? "")])) as unknown as GroupFormValues;
  v.publish_at = String(fd.get("publish_at") ?? "");
  v.batches = batchesFromForm(fd.getAll("batches"));
  v.channels = channelsFromForm(fd.getAll("channels"));
  return v;
}

/** Edit all: writes only the fields that changed, to the group's pending posts more than 30 minutes before publishing. */
export async function editPostGroup(_prev: GroupEditState, fd: FormData): Promise<GroupEditState> {
  const me = await requireAdmin();
  if (!isFullAdmin(me)) return { error: READ_ONLY_MESSAGE };

  const group = String(fd.get("group_id") ?? "");
  if (!UUID.test(group)) return { error: "This post group wasn't found." };
  let orig: GroupFormValues;
  try {
    orig = JSON.parse(String(fd.get("orig") ?? "")) as GroupFormValues;
  } catch {
    return { error: "The form is out of date. Reload the page and try again." };
  }

  const patch = buildGroupPatch(orig, formValues(fd));
  if (Object.keys(patch).length === 0) return { error: "Nothing changed — edit a field first." };
  // 0073: the same checks the database makes, said on the form.
  if ("publish_at" in patch && (!patch.publish_at || isTooSoon(patch.publish_at))) return { error: PUBLISH_TOO_SOON };
  if ("channels" in patch && !patch.channels) return { error: NO_CHANNEL };
  if ("poster_drive_link" in patch && !isLinkOrNA(patch.poster_drive_link)) return { error: `Poster Drive link: ${LINK_MESSAGE}` };

  const supabase = await createClient();
  const { data, error } = await supabase.rpc("edit_post_group", { p_group: group, p_patch: patch });
  if (error) return { error: dbMessage(error, "save the changes") };

  const r = data as { total: number; updated: number; unchanged: number; done: number; locked?: number };
  revalidatePath("/admin/my-posts");
  revalidatePath("/admin/schedule");
  const p = new URLSearchParams();
  const tab = tabFor(patch.publish_at !== undefined ? patch.publish_at : (String(fd.get("publish_iso") ?? "") || null));
  if (tab !== "upcoming") p.set("tab", tab);
  if (fd.get("who") === "everyone") p.set("who", "everyone");
  p.set("edited", [r.updated, r.total, r.done, r.unchanged, r.locked ?? 0].join("-"));
  redirect(`/admin/my-posts?${p.toString()}`);
}

/** Delete: removes the group's pending posts without proof images; keeps the rest. */
export async function deletePostGroup(group: string): Promise<GroupDeleteResult> {
  const me = await requireAdmin();
  if (!isFullAdmin(me)) return { tone: "error", title: "Not allowed", detail: READ_ONLY_MESSAGE };
  if (!UUID.test(group)) return { tone: "error", title: "Couldn't delete", detail: "This post group wasn't found." };

  const supabase = await createClient();
  const { data, error } = await supabase.rpc("delete_post_group", { p_group: group });
  if (error) return { tone: "error", title: "Couldn't delete", detail: dbMessage(error, "delete the posts") };

  revalidatePath("/admin/my-posts");
  revalidatePath("/admin/schedule");
  return deleteResult(data as DeleteCounts);
}

type DeleteCounts = { groups?: number; total: number; deleted: number; kept_done: number; kept_proof: number };

/** "Deleted 30; 10 kept because they're already done; 3 kept because they have proof images". */
function deleteResult(r: DeleteCounts, selected = false): GroupDeleteResult {
  const kept: string[] = [];
  if (r.kept_done) kept.push(`${r.kept_done} kept because ${r.kept_done === 1 ? "it's" : "they're"} already done`);
  if (r.kept_proof) kept.push(`${r.kept_proof} kept because ${r.kept_proof === 1 ? "it has" : "they have"} proof images`);
  const from = selected && r.groups ? ` from ${r.groups} selected ${r.groups === 1 ? "post" : "posts"}` : "";
  if (r.deleted === 0) {
    return { tone: "error", title: "Nothing deleted", detail: kept.length ? `All ${r.total} were kept: ${kept.join("; ")}.` : undefined };
  }
  return { tone: "success", title: `Deleted ${r.deleted}${from}${kept.length ? `; ${kept.join("; ")}` : ""}.` };
}

/** Delete selected (PB-02): the same rules as Delete across several groups; ONE History entry. */
export async function deleteSelectedPostGroups(groups: string[]): Promise<GroupDeleteResult> {
  const me = await requireAdmin();
  if (!isFullAdmin(me)) return { tone: "error", title: "Not allowed", detail: READ_ONLY_MESSAGE };
  const ids = [...new Set((Array.isArray(groups) ? groups : []).map(String))];
  if (ids.length === 0) return { tone: "error", title: "Nothing selected", detail: "Select at least one post." };
  if (ids.length > 200 || !ids.every((g) => UUID.test(g))) {
    return { tone: "error", title: "Couldn't delete", detail: "Some selected posts weren't found. Reload the page and try again." };
  }

  const supabase = await createClient();
  const { data, error } = await supabase.rpc("delete_post_groups", { p_groups: ids });
  if (error) return { tone: "error", title: "Couldn't delete", detail: dbMessage(error, "delete the posts") };

  revalidatePath("/admin/my-posts");
  revalidatePath("/admin/schedule");
  return deleteResult(data as DeleteCounts, true);
}
