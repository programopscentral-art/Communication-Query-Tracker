import { requireAdmin, isFullAdmin } from "@/lib/auth";
import { createClient } from "@/lib/supabase/server";
import { loadDataSourceAccess, onlyLine, MODE_LABEL } from "@/lib/dataSource";
import { Reveal } from "@/components/ui/Reveal";
import { SyncNowButton } from "./SyncNowButton";
import { SwitchModeButton, AddDataSourceAdminForm, RemoveDataSourceAdminButton, GoLiveForm } from "./DataSourceForms";
import { fmtDay } from "@/lib/activity";

// Give the on-demand sync headroom (first full pull can take a while).
export const maxDuration = 60;

export default async function DataSource() {
  // Full admins may "Sync now" (it never changes the mode); only the allow-list
  // (0048) may switch the mode or change the list — the database enforces both.
  const fullAdmin = isFullAdmin(await requireAdmin());
  const supabase = await createClient();
  const access = await loadDataSourceAccess(supabase);
  const canSwitch = fullAdmin && access.canChange;
  // 0051 — read on its own so the page still works before the migration is applied.
  const goLive = await supabase.from("app_settings").select("go_live_date").eq("id", 1).single();
  const goLiveReady = !goLive.error;
  const goLiveDate = (goLive.data?.go_live_date as string | null | undefined) ?? null;
  const { data } = await supabase
    .from("app_settings")
    .select("data_source_mode, last_sheet_sync_at, last_sheet_sync_ok, last_sheet_sync_message, last_sheet_sync_source")
    .eq("id", 1)
    .single();
  const mode = (data?.data_source_mode as "sheet" | "ui") ?? "sheet";
  const last = data?.last_sheet_sync_at
    ? {
        at: data.last_sheet_sync_at as string,
        ok: data.last_sheet_sync_ok as boolean,
        message: (data.last_sheet_sync_message as string) ?? "",
        source: (data.last_sheet_sync_source as string) ?? "manual",
      }
    : null;

  const [{ count: uiCount }, { count: sheetCount }] = await Promise.all([
    supabase.from("tasks").select("*", { count: "exact", head: true }).eq("origin", "ui"),
    supabase.from("tasks").select("*", { count: "exact", head: true }).eq("origin", "sheet"),
  ]);

  return (
    <div className="mx-auto max-w-3xl px-4 py-10 sm:px-6">
      <Reveal>
        <p className="eyebrow mb-2">Control</p>
        <h1 className="font-display text-3xl sm:text-4xl font-extrabold tracking-tight text-ink">Data source</h1>
        <p className="mt-2 font-ui text-sm text-muted">
          Choose what drives the app. Switching never deletes data — it only decides who is the
          source of truth going forward.
        </p>
        {!canSwitch && (
          <p className="mt-4 rounded-xl border border-line bg-canvas px-4 py-3 font-ui text-sm text-ink">
            Current data source: <b>{MODE_LABEL[mode]}</b>. {onlyLine(access.names)}
          </p>
        )}
      </Reveal>

      <Reveal delay={0.06} className="mt-8">
        <div className="grid gap-4 sm:grid-cols-2">
          <ModeCard
            active={mode === "sheet"}
            mode="sheet"
            title="Google Sheet"
            subtitle="Off — Sheet mode"
            desc="The tracker sheet is the source of truth. Imports sync Sheet → app. On a duplicate, the Sheet version wins."
            count={sheetCount ?? 0}
            countLabel="sheet-sourced entries"
            canSwitch={canSwitch}
            footer={
              <>
                <SyncStatus last={last} paused={mode !== "sheet"} />
                {fullAdmin && mode === "sheet" && <SyncNowButton />}
              </>
            }
          />
          <ModeCard
            canSwitch={canSwitch}
            active={mode === "ui"}
            mode="ui"
            title="This app (UI)"
            subtitle="On — UI mode"
            desc="You author entries here and they save straight to the database. Sheet import is paused so it can't overwrite your UI data."
            count={uiCount ?? 0}
            countLabel="UI-authored entries"
          />
        </div>
      </Reveal>

      {goLiveReady && (
        <Reveal delay={0.07} className="mt-8">
          <div className="card p-6">
            <p className="eyebrow mb-2">Go-live date</p>
            <p className="font-ui text-sm text-ink">
              {goLiveDate ? (
                <>
                  <b>{fmtDay(goLiveDate)}</b> — posts and events dated before it are archived: hidden from every page and count, and
                  they never get reminders. Nothing is deleted; see them in{" "}
                  <a href="/admin/archive" className="text-accent hover:underline">Admin → Archive</a>.
                </>
              ) : (
                "Not set — nothing is archived."
              )}
            </p>
            {canSwitch ? (
              <GoLiveForm current={goLiveDate} />
            ) : (
              <p className="mt-2 font-ui text-xs text-muted">Only {access.names.join(" and ") || "the data-source admins"} can change it.</p>
            )}
          </div>
        </Reveal>
      )}

      <Reveal delay={0.08} className="mt-8">
        <div className="card p-6">
          <p className="eyebrow mb-2">Who can change the data source</p>
          {access.loadError ? (
            <p className="font-ui text-sm text-danger">The list couldn&apos;t be loaded.</p>
          ) : (
            <ul className="divide-y divide-line-soft">
              {access.admins.map((a) => (
                <li key={a.email} className="flex flex-wrap items-center justify-between gap-3 py-2.5">
                  <span className="font-ui text-sm">
                    <span className="font-semibold text-ink">{a.display_name}</span>{" "}
                    <span className="text-muted">· {a.email}</span>
                  </span>
                  {canSwitch && (
                    <RemoveDataSourceAdminButton email={a.email} name={a.display_name} disabled={access.admins.length <= 1} />
                  )}
                </li>
              ))}
            </ul>
          )}
          {canSwitch ? (
            <>
              <AddDataSourceAdminForm />
              <p className="mt-3 font-ui text-xs text-muted">
                Only people on this list can switch the data source or change the list. Only full admins who have signed in can be
                added, and the list can never be empty. Every change is recorded in History.
              </p>
            </>
          ) : (
            <p className="mt-3 font-ui text-xs text-muted">Only people on this list can switch the data source or change the list.</p>
          )}
        </div>
      </Reveal>

      <Reveal delay={0.1} className="mt-8">
        <div className="card p-6">
          <p className="eyebrow mb-2">How conflicts are handled</p>
          <ul className="space-y-2 font-ui text-sm text-muted">
            <li>• Both writers save into the same table, so every screen always shows one merged, live view.</li>
            <li>• <b className="text-ink">Duplicate rule:</b> if the same entry exists from both Sheet and UI, the <b className="text-ink">Sheet copy wins</b> — the UI duplicate is dropped on import (matched by content signature).</li>
            <li>• <b className="text-ink">Auto-sync:</b> the Sheet is pulled automatically every few minutes — new rows appear, and Status / Actual date / Issue changes made in the Sheet flow into the app.</li>
            <li>• <b className="text-ink">In-app updates are kept:</b> a BOA&apos;s status/blocker update in the app is only overwritten if the Sheet changes that same row afterwards.</li>
            <li>• In <b className="text-ink">UI mode</b>, the Sheet import is skipped entirely, so UI entries are never clobbered.</li>
          </ul>
        </div>
      </Reveal>
    </div>
  );
}

function ago(iso: string): string {
  const s = Math.max(0, Math.round((Date.now() - new Date(iso).getTime()) / 1000));
  if (s < 60) return "just now";
  const m = Math.round(s / 60);
  if (m < 60) return `${m} min ago`;
  const h = Math.round(m / 60);
  if (h < 24) return `${h} h ago`;
  return `${Math.round(h / 24)} d ago`;
}

function SyncStatus({ last, paused }: { last: { at: string; ok: boolean; message: string; source: string } | null; paused: boolean }) {
  if (!last) {
    return (
      <p className="mt-4 rounded-xl border border-dashed border-line px-3 py-2 font-ui text-xs text-muted">
        No sync recorded yet.
      </p>
    );
  }
  if (paused) {
    return (
      <p className="mt-4 rounded-xl border border-line bg-canvas px-3 py-2 font-ui text-xs text-muted">
        <span className="font-semibold text-ink">Sync paused</span> (UI mode) · last sync {ago(last.at)}:{" "}
        {last.ok ? last.message : `Failed — ${last.message}`}
      </p>
    );
  }
  return (
    <div
      className={`mt-4 rounded-xl border px-3 py-2 font-ui text-xs ${
        last.ok ? "border-line bg-canvas text-muted" : "border-danger/40 bg-red-50 text-danger"
      }`}
    >
      <p>
        <span className="font-semibold text-ink">Last sync:</span> {ago(last.at)} ·{" "}
        {last.source === "auto" ? "automatic" : "manual"}
      </p>
      <p className="mt-0.5">{last.ok ? last.message : `Failed — ${last.message}`}</p>
    </div>
  );
}

function ModeCard({
  canSwitch,
  active,
  mode,
  title,
  subtitle,
  desc,
  count,
  countLabel,
  footer,
}: {
  canSwitch: boolean;
  active: boolean;
  mode: "sheet" | "ui";
  title: string;
  subtitle: string;
  desc: string;
  count: number;
  countLabel: string;
  footer?: React.ReactNode;
}) {
  return (
    <div className={`card p-6 transition-all ${active ? "ring-2 ring-accent" : "opacity-90"}`}>
      <div className="flex items-center justify-between">
        <p className="font-ui text-xs font-semibold uppercase tracking-wider text-muted">{subtitle}</p>
        {active && <span className="rounded-full bg-accent-soft px-2 py-0.5 font-ui text-xs font-semibold text-accent">Active</span>}
      </div>
      <h2 className="mt-2 font-display text-2xl font-bold text-ink">{title}</h2>
      <p className="mt-2 font-ui text-sm text-muted">{desc}</p>
      <p className="mt-3 font-ui text-xs text-muted">
        <span className="text-lg font-bold text-ink">{count.toLocaleString("en-IN")}</span> {countLabel}
      </p>
      {!active && canSwitch && <SwitchModeButton mode={mode} title={title} />}
      {footer}
    </div>
  );
}
