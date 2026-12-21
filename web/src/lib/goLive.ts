// Go-live date (0051): posts and events dated before app_settings.go_live_date are archived (hidden from every
// login) the moment they're created. The New event form refuses a start date before it, so an admin never lands
// on a 404 for an event that was archived on arrival. Pure helpers: safe in the browser and on the server.
// The date itself is always read from app_settings.go_live_date (loadGoLiveDate) — the same value the archive
// trigger (archive_new_event) uses; never hard-code it.

const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];

/** "2026-12-01" → "1 Dec 2026". */
export function fmtGoLive(d: string): string {
  const [y, m, day] = d.slice(0, 10).split("-").map(Number);
  return `${day} ${MONTHS[m - 1]} ${y}`;
}

/** Is this start date (YYYY-MM-DD) before the go-live date? No go-live date → never. */
export function beforeGoLive(date: string, goLive: string | null | undefined): boolean {
  return !!goLive && /^\d{4}-\d{2}-\d{2}$/.test(date) && date < goLive.slice(0, 10);
}

export function goLiveEventMessage(goLive: string): string {
  const d = fmtGoLive(goLive);
  return `Events dated before the go-live date (${d}) are archived. Pick a start date on or after ${d}.`;
}

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type DB = { from: (t: string) => any };
/** app_settings.go_live_date ("YYYY-MM-DD") or null. Readable by every admin. */
export async function loadGoLiveDate(supabase: DB): Promise<string | null> {
  const { data } = await supabase.from("app_settings").select("go_live_date").eq("id", 1).single();
  return ((data?.go_live_date as string | null | undefined) ?? null)?.slice(0, 10) ?? null;
}
