import "server-only";
import type { SupabaseClient } from "@supabase/supabase-js";
import { createAdminClient } from "@/lib/supabase/admin";
import { PROOF_BUCKET } from "@/lib/proof";
import type { ItemCounts, StudentCounts, StudentRow } from "@/lib/studentCsv";
import { DEFAULT_TIMING, type AssetAck, type AssetItem, type AssetTiming, type Dispatch, type LogRow, type Receiver, type Row } from "@/lib/assets";

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type DB = SupabaseClient<any>;

const DISPATCH_COLS =
  "id, code, created_by, university_id, event_name, origin, dispatch_date, courier, tracking_id, tracking_url, expected_delivery, note, packed_photos, receipt_photos, status, rounds, clock_start, ack_note, ack_by, ack_at, review_remark, reviewed_by, reviewed_at, cancel_reason, cancelled_by, cancelled_at, created_at, updated_at, no_students, student_list_id, student_list_name, student_list_by, student_list_at";

async function paged<T>(fetch: (from: number, to: number) => PromiseLike<{ data: T[] | null; error: { message: string } | null }>): Promise<T[]> {
  const out: T[] = [];
  for (let from = 0; ; from += 1000) {
    const { data, error } = await fetch(from, from + 999);
    if (error) throw new Error(error.message);
    out.push(...(data ?? []));
    if (!data || data.length < 1000) break;
  }
  return out;
}
const chunks = <T,>(xs: T[], n = 200) => Array.from({ length: Math.ceil(xs.length / n) }, (_, i) => xs.slice(i * n, i * n + n));

export type LoadedRow = Row & { universityCode: string };

/** Every dispatch the signed-in user may read (row rules decide: admins all; staff only theirs, not cancelled),
 *  with items, confirmations, receivers, university and the raiser's name. */
export async function loadDispatches(supabase: DB, opts: { ids?: string[] } = {}): Promise<LoadedRow[]> {
  const ds = await paged<Dispatch>((a, b) => {
    let q = supabase.from("asset_dispatches").select(DISPATCH_COLS).order("created_at", { ascending: false }).range(a, b);
    if (opts.ids) q = q.in("id", opts.ids);
    return q;
  });
  if (!ds.length) return [];
  const ids = ds.map((d) => d.id);
  const items: (AssetItem & { dispatch_id: string })[] = [];
  const acks: (AssetAck & { dispatch_id: string })[] = [];
  const recv: { dispatch_id: string; boa_id: string }[] = [];
  for (const part of chunks(ids)) {
    const [i, k, r] = await Promise.all([
      supabase.from("asset_items").select("id, dispatch_id, position, name, category, asset_tag, serial, qty, condition, remarks, student_product, student_only_new").in("dispatch_id", part).order("position"),
      supabase.from("asset_item_acks").select("item_id, dispatch_id, outcome, qty_received, photos").in("dispatch_id", part),
      supabase.from("asset_dispatch_receivers").select("dispatch_id, boa_id").in("dispatch_id", part),
    ]);
    for (const x of [i, k, r]) if (x.error) throw new Error(x.error.message);
    items.push(...((i.data ?? []) as typeof items));
    acks.push(...((k.data ?? []) as typeof acks));
    recv.push(...((r.data ?? []) as typeof recv));
  }

  const uniIds = [...new Set(ds.map((d) => d.university_id))];
  const { data: unis } = await supabase.from("universities").select("id, name, code").in("id", uniIds);
  const uniById = new Map((unis ?? []).map((u) => [u.id as string, u as { id: string; name: string; code: string }]));
  const people = await receiverDetails(supabase, recv.map((r) => ({ boa_id: r.boa_id, university_id: ds.find((d) => d.id === r.dispatch_id)!.university_id })));
  const names = await userNames([...new Set(ds.map((d) => d.created_by))]);

  return ds.map((d) => ({
    d,
    universityName: uniById.get(d.university_id)?.name ?? "—",
    universityCode: uniById.get(d.university_id)?.code ?? "",
    raiser: names.get(d.created_by) ?? "—",
    items: items.filter((i) => i.dispatch_id === d.id),
    acks: new Map(acks.filter((a) => a.dispatch_id === d.id).map((a) => [a.item_id, a])),
    receivers: recv.filter((r) => r.dispatch_id === d.id).map((r) => people.get(`${d.university_id}|${r.boa_id}`) ?? {
      boa_id: r.boa_id, name: "—", designation: null, employee_id: null, receive_reminders: false, email: null, active: false,
    }),
  }));
}

/** Staff details for (university, staff) pairs: name, designation, employee ID, "receive reminders" at that university. */
export async function receiverDetails(supabase: DB, pairs: { boa_id: string; university_id: string }[]): Promise<Map<string, Receiver>> {
  const out = new Map<string, Receiver>();
  const boaIds = [...new Set(pairs.map((p) => p.boa_id))];
  if (!boaIds.length) return out;
  const rows: { university_id: string; receive_reminders: boolean; boas: { id: string; name: string; designation: string | null; employee_id: string | null; email: string | null; active: boolean } | null }[] = [];
  for (const part of chunks(boaIds)) {
    const { data } = await supabase
      .from("university_boas")
      .select("university_id, receive_reminders, boas(id, name, designation, employee_id, email, active)")
      .in("boa_id", part);
    rows.push(...((data ?? []) as unknown as typeof rows));
  }
  const byPair = new Map(rows.filter((r) => r.boas).map((r) => [`${r.university_id}|${r.boas!.id}`, r]));
  // A staff member's record without a readable link (e.g. moved university) still has a name.
  const missing = boaIds.filter((id) => !rows.some((r) => r.boas?.id === id));
  const loose = new Map<string, { id: string; name: string; designation: string | null; employee_id: string | null; email: string | null; active: boolean }>();
  if (missing.length) {
    const { data } = await createAdminClient().from("boas").select("id, name, designation, employee_id, email, active").in("id", missing);
    for (const b of data ?? []) loose.set(b.id as string, b as never);
  }
  for (const p of pairs) {
    const k = `${p.university_id}|${p.boa_id}`;
    const r = byPair.get(k);
    const b = r?.boas ?? loose.get(p.boa_id) ?? [...byPair.values()].find((x) => x.boas?.id === p.boa_id)?.boas;
    if (!b) continue;
    out.set(k, {
      boa_id: b.id, name: b.name, designation: b.designation, employee_id: b.employee_id, email: b.email, active: b.active,
      receive_reminders: !!r?.receive_reminders,
    });
  }
  return out;
}

/** Display names for logins (raised by / confirmed by / reviewed by). Names only. */
export async function userNames(ids: (string | null | undefined)[]): Promise<Map<string, string>> {
  const list = [...new Set(ids.filter((x): x is string => !!x))];
  const out = new Map<string, string>();
  if (!list.length) return out;
  const { data } = await createAdminClient().from("app_users").select("id, full_name, email, boas(name)").in("id", list);
  for (const u of (data ?? []) as unknown as { id: string; full_name: string | null; email: string | null; boas: { name: string } | null }[]) {
    out.set(u.id, u.full_name?.trim() || u.boas?.name?.trim() || u.email || "—");
  }
  return out;
}

export async function loadLog(supabase: DB, dispatchId: string): Promise<LogRow[]> {
  const { data } = await supabase.from("asset_dispatch_log").select("id, at, actor, text").eq("dispatch_id", dispatchId).order("at").order("id");
  return (data ?? []) as LogRow[];
}

/** 10-minute signed links for photo paths that came from rows the user could read. */
export async function signPhotos(paths: string[]): Promise<Record<string, string>> {
  const list = [...new Set(paths.filter(Boolean))];
  if (!list.length) return {};
  const { data } = await createAdminClient().storage.from(PROOF_BUCKET).createSignedUrls(list, 600);
  const out: Record<string, string> = {};
  for (const s of data ?? []) if (s.path && s.signedUrl) out[s.path] = s.signedUrl;
  return out;
}

export function rowPhotos(r: Row): string[] {
  return [...r.d.packed_photos, ...r.d.receipt_photos, ...[...r.acks.values()].flatMap((a) => a.photos)];
}

/** A university's active staff (for the receiver checkboxes), with slot info. */
export async function universityStaff(supabase: DB, universityIds: string[]): Promise<Record<string, Receiver[]>> {
  const out: Record<string, Receiver[]> = {};
  for (const part of chunks(universityIds)) {
    const { data } = await supabase
      .from("university_boas")
      .select("university_id, receive_reminders, boas(id, name, designation, employee_id, email, active)")
      .in("university_id", part);
    for (const r of (data ?? []) as unknown as { university_id: string; receive_reminders: boolean; boas: { id: string; name: string; designation: string | null; employee_id: string | null; email: string | null; active: boolean } | null }[]) {
      if (!r.boas?.active) continue;
      const list = (out[r.university_id] ??= []);
      if (list.some((x) => x.boa_id === r.boas!.id)) continue;
      list.push({ boa_id: r.boas.id, name: r.boas.name, designation: r.boas.designation, employee_id: r.boas.employee_id, email: r.boas.email, active: true, receive_reminders: r.receive_reminders });
    }
  }
  return out;
}

/** PM / COS of a university, for "… tagged on <date>": "Lalitha (PM) and Sandeep (COS)". */
export function escalationNames(staff: Receiver[] | undefined): string {
  const people = (staff ?? []).filter((s) => ["PM", "COS"].includes((s.designation ?? "").trim().toUpperCase()));
  const parts = people.map((s) => `${s.name} (${(s.designation ?? "").trim().toUpperCase()})`);
  return parts.length > 1 ? `${parts.slice(0, -1).join(", ")} and ${parts[parts.length - 1]}` : parts[0] ?? "";
}

/** Rows → what the client screens receive (Maps flattened; History, names and PM / COS added). */
export async function toDTOs(supabase: DB, rows: LoadedRow[], staffByUni: Record<string, Receiver[]>) {
  const logs: (LogRow & { dispatch_id: string })[] = [];
  for (const part of chunks(rows.map((r) => r.d.id))) {
    const { data } = await supabase.from("asset_dispatch_log").select("id, dispatch_id, at, actor, text").in("dispatch_id", part).order("at").order("id");
    logs.push(...((data ?? []) as typeof logs));
  }
  const names = await userNames(rows.flatMap((r) => [r.d.ack_by, r.d.reviewed_by, r.d.cancelled_by, r.d.student_list_by]));
  const counts = await loadStudentItemCounts(supabase, rows.map((r) => r.d.id));
  return rows.map((r) => ({
    d: r.d,
    universityName: r.universityName,
    universityCode: r.universityCode,
    raiser: r.raiser,
    items: r.items.map((i) => omitDispatch(i)),
    acks: [...r.acks.values()].map((a) => omitDispatch(a)),
    receivers: r.receivers,
    log: logs.filter((l) => l.dispatch_id === r.d.id).map((l) => omitDispatch(l)),
    ackByName: r.d.ack_by ? names.get(r.d.ack_by) ?? null : null,
    reviewedByName: r.d.reviewed_by ? names.get(r.d.reviewed_by) ?? null : null,
    cancelledByName: r.d.cancelled_by ? names.get(r.d.cancelled_by) ?? null : null,
    studentListByName: r.d.student_list_by ? names.get(r.d.student_list_by) ?? null : null,
    studentItems: counts.get(r.d.id) ?? [],
    escalationNames: escalationNames(staffByUni[r.d.university_id]),
  }));
}

/** Student counts per dispatch (0076 view asset_student_counts; row rules apply). No row = no list. */
export async function loadStudentCounts(supabase: DB, ids: string[]): Promise<Map<string, StudentCounts>> {
  const out = new Map<string, StudentCounts>();
  for (const part of chunks(ids)) {
    const { data, error } = await supabase.from("asset_student_counts").select("dispatch_id, total, given, not_given").in("dispatch_id", part);
    if (error) throw new Error(error.message);
    for (const x of (data ?? []) as (StudentCounts & { dispatch_id: string })[]) out.set(x.dispatch_id, { total: x.total, given: x.given, not_given: x.not_given });
  }
  return out;
}

/** Student counts per product line (0078 view asset_student_item_counts; row rules apply). Lines without
 *  students have no row. */
export async function loadStudentItemCounts(supabase: DB, ids: string[]): Promise<Map<string, ItemCounts[]>> {
  const out = new Map<string, ItemCounts[]>();
  for (const part of chunks(ids)) {
    const { data, error } = await supabase.from("asset_student_item_counts").select("dispatch_id, item_id, total, given, not_given").in("dispatch_id", part);
    if (error) throw new Error(error.message);
    for (const x of (data ?? []) as (ItemCounts & { dispatch_id: string })[]) {
      (out.get(x.dispatch_id) ?? out.set(x.dispatch_id, []).get(x.dispatch_id)!).push({ item_id: x.item_id, total: x.total, given: x.given, not_given: x.not_given });
    }
  }
  return out;
}

/** One dispatch's students, every product line, in list order (row rules: admins, or a ticked receiver of a
 *  dispatch that isn't cancelled). */
export const STUDENT_COLS = "id, item_id, niat_id, name, batch, status, remarks, marked_by, marked_at";
export async function loadStudents(supabase: DB, dispatchId: string): Promise<StudentRow[]> {
  return paged<StudentRow>((a, b) => supabase.from("asset_students")
    .select(STUDENT_COLS).eq("dispatch_id", dispatchId).order("item_id").order("position").range(a, b));
}

// ── Saved student lists (0078) ───────────────────────────────────────────────
export type SavedList = {
  id: string; name: string; file_name: string | null; uploaded_by_name: string; uploaded_at: string;
  /** [list_id, university_id, product, students] rows of the counts view, for this list. */
  counts: { university_id: string; product: string; students: number }[];
};
/** Every saved list with its per university × product counts (admins only — row rules). */
export async function loadStudentLists(supabase: DB): Promise<SavedList[]> {
  const { data: lists, error } = await supabase.from("student_lists").select("id, name, file_name, uploaded_by, uploaded_at").order("uploaded_at", { ascending: false });
  if (error) throw new Error(error.message);
  if (!lists?.length) return [];
  const counts = await paged<{ list_id: string; university_id: string; product: string; students: number }>((a, b) =>
    supabase.from("student_list_product_counts").select("list_id, university_id, product, students").order("list_id").order("product").range(a, b));
  const names = await userNames(lists.map((l) => l.uploaded_by as string | null));
  return lists.map((l) => ({
    id: l.id as string, name: l.name as string, file_name: (l.file_name as string | null) ?? null,
    uploaded_by_name: (l.uploaded_by && names.get(l.uploaded_by as string)) || "—", uploaded_at: l.uploaded_at as string,
    counts: counts.filter((c) => c.list_id === l.id).map((c) => ({ university_id: c.university_id, product: c.product, students: c.students })),
  }));
}

function omitDispatch<T extends object>(x: T): T {
  const copy = { ...x } as T & { dispatch_id?: string };
  delete copy.dispatch_id;
  return copy;
}

// ── Reminder timing (0075) ──────────────────────────────────────────────────
export type AssetTimingInfo = AssetTiming & { updatedBy: string | null; updatedAt: string | null };

/** The Assets reminder setting. Read with the service connection: staff screens need the days too, but the row
 *  rules let only admins read the table. Falls back to the defaults (= the 0074 behaviour) if it can't be read. */
export async function loadAssetTiming(): Promise<AssetTimingInfo> {
  const { data } = await createAdminClient()
    .from("asset_settings").select("remind_hour, remind_after_days, escalate_after_days, updated_by, updated_at").eq("id", 1).maybeSingle();
  if (!data) return { ...DEFAULT_TIMING, updatedBy: null, updatedAt: null };
  return {
    remindHour: data.remind_hour as number, remindDays: data.remind_after_days as number, escalateDays: data.escalate_after_days as number,
    updatedBy: (data.updated_by as string | null) ?? null, updatedAt: (data.updated_by ? (data.updated_at as string) : null),
  };
}
