import { requireAdmin, isFullAdmin } from "@/lib/auth";
import { createClient } from "@/lib/supabase/server";
import { loadAssetTiming, loadDispatches, loadStudentLists, rowPhotos, signPhotos, toDTOs, universityStaff } from "@/lib/assetQueries";
import { DEFAULT_CATEGORIES, DEFAULT_COURIERS } from "@/lib/assets";
import { AdminAssets } from "@/components/assets/AdminAssets";

// Admin → Assets (0074): dispatches of materials to universities and whether they arrived.
// Full + read-only admins read everything (row rules); only full admins get the write buttons (the database
// functions refuse everyone else anyway).
export const dynamic = "force-dynamic";

const uniq = (xs: (string | null | undefined)[]) =>
  [...new Map(xs.filter((x): x is string => !!x?.trim()).map((x) => [x.trim().toLowerCase(), x.trim()])).values()].sort((a, b) => a.localeCompare(b));

export default async function AssetsPage({ searchParams }: { searchParams: Promise<{ d?: string }> }) {
  const me = await requireAdmin();
  const sp = await searchParams;
  const supabase = await createClient();

  const [rows, { data: allUnis, error: uniError }, timing, lists] = await Promise.all([
    loadDispatches(supabase),
    // Concealed universities are hidden from every login by the row rules. Pickers: not hidden; a student-list CSV
    // may name any of them (hidden included), like the database's student_list_university().
    supabase.from("universities").select("id, name, code, hidden").order("name"),
    loadAssetTiming(),
    loadStudentLists(supabase),
  ]);
  const unis = (allUnis ?? []).filter((u) => !u.hidden);
  const staffByUni = await universityStaff(supabase, [...new Set([...unis.map((u) => u.id as string), ...rows.map((r) => r.d.university_id)])]);
  const [dtos, urls] = await Promise.all([toDTOs(supabase, rows, staffByUni), signPhotos(rows.flatMap(rowPhotos))]);

  const maxCode = rows.reduce((n, r) => Math.max(n, Number(r.d.code.slice(3)) || 0), 0) + 1;
  const nextCode = `PD-${maxCode < 1000 ? String(maxCode).padStart(3, "0") : maxCode}`;

  return (
    <AdminAssets
      rows={dtos}
      urls={urls}
      me={me.id}
      canEdit={isFullAdmin(me)}
      universities={unis.map((u) => ({ id: u.id as string, name: u.name as string }))}
      lists={lists}
      // null = couldn't read them: the upload card says so (and retries) instead of treating every row as unmatched.
      listUniversities={uniError || !allUnis ? null : allUnis.map((u) => ({ id: u.id as string, name: u.name as string, code: u.code as string, hidden: !!u.hidden }))}
      staffByUni={staffByUni}
      suggestions={{
        events: uniq(rows.map((r) => r.d.event_name)),
        couriers: uniq([...DEFAULT_COURIERS, ...rows.map((r) => r.d.courier)]),
        categories: uniq([...DEFAULT_CATEGORIES, ...rows.flatMap((r) => r.items.map((i) => i.category))]),
        products: uniq(rows.flatMap((r) => r.items.map((i) => i.name))),
      }}
      nextCode={nextCode}
      timing={{ remindHour: timing.remindHour, remindDays: timing.remindDays, escalateDays: timing.escalateDays }}
      initialSelected={sp.d && /^[0-9a-f-]{36}$/i.test(sp.d) ? sp.d : null}
    />
  );
}
