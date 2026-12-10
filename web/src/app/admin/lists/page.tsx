import { requireAdmin, isFullAdmin } from "@/lib/auth";
import { createClient } from "@/lib/supabase/server";
import { Reveal } from "@/components/ui/Reveal";
import { ReadOnlyNotice } from "@/components/ReadOnlyNotice";
import { ALL_BATCHES } from "@/lib/batches";
import { RenameForm, HideButton, DeleteForm, SearchableList, GroupEditor, DeleteGroupForm } from "./ListsForms";
import { loadListGroups } from "@/lib/universityGroups";
import { fmtIST } from "@/lib/format";

// Admin → Lists (0054): universities and batches. Full admins rename / hide / delete;
// read-only admins view. Every change is recorded in History.
// University groups (0069): full admins create / edit / delete; read-only admins view.
type Usage = Record<string, number>;
type Uni = { id: string; name: string; code: string; aliases: string[] | null; hidden: boolean };
type Batch = { value: string; aliases: string[] | null; hidden: boolean };

const LABEL: Record<string, string> = {
  posts: "posts", events: "events", staff_links: "staff links", webhook: "Teams webhook", teams_cards: "Teams cards",
  announcements: "announcements", tickets: "tickets", escalation_contacts: "escalation contacts",
};
// What blocks a delete (same list as delete_university() in 0054).
const UNI_IN_USE = ["posts", "events", "staff_links", "webhook", "teams_cards", "announcements", "tickets", "escalation_contacts"];
/** "120 posts (118 archived), 3 staff links" — or null when nothing uses it. */
function inUseText(u: Usage, keys: string[]): string | null {
  const bits = keys.filter((k) => (u[k] ?? 0) > 0).map((k) => {
    const arch = k === "posts" ? u.posts_archived : k === "events" ? u.events_archived : 0;
    return `${u[k]} ${LABEL[k]}${arch ? ` (${arch} archived)` : ""}`;
  });
  return bits.length ? bits.join(", ") : null;
}

export default async function ListsPage() {
  const full = isFullAdmin(await requireAdmin());
  const supabase = await createClient();
  const [{ data: unis, error: ue }, { data: batches, error: be }] = await Promise.all([
    supabase.from("universities").select("id, name, code, aliases, hidden").order("name"),
    supabase.from("ref_batch").select("value, aliases, hidden").order("sort_order").order("value"),
  ]);
  const uniUsage = new Map<string, Usage>();
  const batchUsage = new Map<string, Usage>();
  await Promise.all([
    ...((unis ?? []) as Uni[]).map(async (u) => uniUsage.set(u.id, ((await supabase.rpc("university_usage", { p_id: u.id })).data ?? {}) as Usage)),
    ...((batches ?? []) as Batch[]).map(async (b) => batchUsage.set(b.value, ((await supabase.rpc("batch_usage", { p_value: b.value })).data ?? {}) as Usage)),
  ]);
  const notReady = ue || be;
  // University groups (0069): every university the admin can see, for names and the editor's tick list.
  const groupUnis = ((unis ?? []) as Uni[]).map((u) => ({ id: u.id, name: u.name, hidden: u.hidden }));
  const { groups, error: ge } = await loadListGroups(supabase, groupUnis);

  return (
    <div className="mx-auto max-w-6xl px-4 py-10 sm:px-6">
      <Reveal>
        <p className="eyebrow mb-2">Admin</p>
        <h1 className="font-display text-3xl sm:text-4xl font-extrabold tracking-tight text-ink">Lists</h1>
        <p className="mt-2 max-w-3xl font-ui text-sm text-muted">
          Universities and batches. <b className="text-ink">Rename</b> keeps the old name as an alias, so the sheet syncs still match it;
          posts, events, staff links and Teams settings follow automatically, and a university&apos;s board address never changes.{" "}
          <b className="text-ink">Delete</b> is only possible when nothing uses it (archived posts and events count); otherwise{" "}
          <b className="text-ink">hide</b> it — it disappears from the pickers while its data, boards and syncs keep working. Every change is
          recorded in History.
        </p>
        {!full && <ReadOnlyNotice what="change these lists" className="mt-3" />}
      </Reveal>

      {notReady ? (
        <p className="mt-8 font-ui text-sm text-danger">The lists aren&apos;t available yet.</p>
      ) : (
        <>
          <Reveal delay={0.04} className="mt-8">
            <h2 className="mb-3 font-ui text-sm font-semibold text-ink">Universities ({(unis ?? []).length})</h2>
            <SearchableList
              label="Search universities"
              placeholder="Search by name, board code or alias"
              items={((unis ?? []) as Uni[]).map((u) => {
                const use = uniUsage.get(u.id) ?? {};
                const inUse = inUseText(use, UNI_IN_USE);
                const aliases = (u.aliases ?? []).filter((a) => a !== u.name);
                return {
                  key: u.id,
                  search: [u.name, u.code, ...aliases, u.hidden ? "hidden" : ""].join(" ").toLowerCase(),
                  node: (
                  <div className="grid gap-3 p-4 lg:grid-cols-[1.2fr_1.5fr_auto]">
                    <div className="min-w-0">
                      <p className="font-ui text-sm font-semibold text-ink">
                        {u.name} <span className="font-normal text-muted">· /u/{u.code}</span>
                        {u.hidden && <span className="ml-2 rounded-full bg-line-soft px-2 py-0.5 text-[11px] text-muted">hidden</span>}
                      </p>
                      {aliases.length > 0 && <p className="mt-0.5 truncate font-ui text-[11px] text-muted" title={aliases.join(" · ")}>Also matches: {aliases.join(" · ")}</p>}
                      <p className="mt-1 font-ui text-xs text-muted">{inUse ?? "Not used by anything — can be deleted"}</p>
                    </div>
                    {full ? <RenameForm kind="university" id={u.id} current={u.name} /> : <span />}
                    {full && (
                      <div className="flex flex-col items-start gap-2 lg:items-end">
                        <HideButton kind="university" id={u.id} hidden={u.hidden} />
                        <DeleteForm kind="university" id={u.id} name={u.name} inUse={inUse} />
                      </div>
                    )}
                  </div>
                  ),
                };
              })}
            />
          </Reveal>

          <Reveal delay={0.06} className="mt-8">
            <h2 className="mb-1 font-ui text-sm font-semibold text-ink">Batches ({(batches ?? []).length})</h2>
            <p className="mb-3 font-ui text-xs text-muted">“{ALL_BATCHES}” means every batch and isn&apos;t in this list — it can&apos;t be renamed or deleted.</p>
            <SearchableList
              label="Search batches"
              placeholder="Search by batch name or old name"
              items={((batches ?? []) as Batch[]).map((b) => {
                const use = batchUsage.get(b.value) ?? {};
                const inUse = inUseText(use, ["posts", "events"]);
                return {
                  key: b.value,
                  search: [b.value, ...(b.aliases ?? []), b.hidden ? "hidden" : ""].join(" ").toLowerCase(),
                  node: (
                  <div className="grid gap-3 p-4 lg:grid-cols-[1.2fr_1.5fr_auto]">
                    <div className="min-w-0">
                      <p className="font-ui text-sm font-semibold text-ink">
                        {b.value}
                        {b.hidden && <span className="ml-2 rounded-full bg-line-soft px-2 py-0.5 text-[11px] text-muted">hidden</span>}
                      </p>
                      {(b.aliases ?? []).length > 0 && <p className="mt-0.5 font-ui text-[11px] text-muted">Also matches: {(b.aliases ?? []).join(" · ")}</p>}
                      <p className="mt-1 font-ui text-xs text-muted">{inUse ?? "Not used by any post or event"}</p>
                    </div>
                    {full ? <RenameForm kind="batch" id={b.value} current={b.value} /> : <span />}
                    {full && (
                      <div className="flex flex-col items-start gap-2 lg:items-end">
                        <HideButton kind="batch" id={b.value} hidden={b.hidden} />
                        <DeleteForm kind="batch" id={b.value} name={b.value} inUse={inUse} />
                      </div>
                    )}
                  </div>
                  ),
                };
              })}
            />
          </Reveal>

          <Reveal delay={0.08} className="mt-8">
            <section id="groups" className="scroll-mt-24">
              <div className="mb-1 flex flex-wrap items-center justify-between gap-3">
                <h2 className="font-ui text-sm font-semibold text-ink">University groups ({groups.length})</h2>
                {full && !ge && <GroupEditor universities={groupUnis} />}
              </div>
              <p className="mb-3 max-w-3xl font-ui text-xs text-muted">
                Saved sets of universities, e.g. “GRIT”. In <b className="text-ink">＋ New</b> and <b className="text-ink">New event</b>, ticking a group ticks
                its universities. Editing or deleting a group only changes future selections — posts and events already created stay as they are.
                Hidden universities can&apos;t be added; one hidden after it joined stays in the group but is left out of selections.
              </p>
              {ge ? (
                <p className="font-ui text-sm text-danger">University groups aren&apos;t available yet.</p>
              ) : groups.length === 0 ? (
                <p className="card p-4 font-ui text-sm text-muted">No groups yet.{full ? " Use “＋ New group” to create one." : ""}</p>
              ) : (
                <SearchableList
                  label="Search university groups"
                  placeholder="Search by group or university name"
                  items={groups.map((g) => {
                    const usable = g.members.filter((m) => !m.hidden).length;
                    const edited = g.updatedAt !== g.createdAt;
                    return {
                      key: g.id,
                      search: [g.name, ...g.members.map((m) => m.name)].join(" ").toLowerCase(),
                      node: (
                        <div className="grid gap-3 p-4 lg:grid-cols-[1fr_auto]">
                          <div className="min-w-0">
                            <p className="font-ui text-sm font-semibold text-ink">
                              {g.name} <span className="font-normal text-muted">· {usable}</span>
                            </p>
                            <p className="mt-1 font-ui text-xs text-ink">
                              {g.members.map((m, i) => (
                                <span key={m.id}>
                                  {i > 0 && ", "}
                                  {m.name}
                                  {m.hidden && <span className="text-muted"> (hidden — left out of selections)</span>}
                                </span>
                              ))}
                            </p>
                            <p className="mt-1 font-ui text-[11px] text-muted">
                              Created {fmtIST(g.createdAt)}{g.createdBy ? ` by ${g.createdBy}` : ""}
                              {edited && ` · edited ${fmtIST(g.updatedAt)}${g.updatedBy ? ` by ${g.updatedBy}` : ""}`}
                            </p>
                          </div>
                          {full && (
                            <div className="flex flex-col items-start gap-2 lg:items-end">
                              <GroupEditor group={{ id: g.id, name: g.name, memberIds: g.members.map((m) => m.id) }} universities={groupUnis} />
                              <DeleteGroupForm id={g.id} name={g.name} />
                            </div>
                          )}
                        </div>
                      ),
                    };
                  })}
                />
              )}
            </section>
          </Reveal>
        </>
      )}
    </div>
  );
}
