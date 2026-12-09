"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useRef, useState, useTransition } from "react";
import { STATUS_LABEL, STATUS_STYLES } from "@/lib/format";
import { lockReason, LOCKED_DONE, LOCKED_IN_PROGRESS, LOCKED_SOON } from "@/lib/postLock";
import { deletePostGroup, deleteSelectedPostGroups, type GroupDeleteResult } from "@/app/post-group-actions";

export type MyPostsGroupView = {
  key: string;
  groupId: string | null; // the stored post_group_id — Edit all / Delete need it
  message: string;
  channel: string | null;
  contentType: string | null;
  batches: string;
  publishLabel: string;
  createdLabel: string;
  editedLabel: string | null; // latest "Edited" time of the group's posts (0063); null = never edited
  creatorName: string | null; // shown only in "Everyone"
  published: number;
  blocked: number;
  pending: number;
  posts: { id: string; status: string; uniName: string; uniCode: string | null; proofCount: number; publishAt: string | null; channelsTotal: number; channelsDone: number }[];
};

type Post = MyPostsGroupView["posts"][number];

const LEGEND = ["published", "pending", "in_progress", "blocked", "restricted"];

/** What Delete would do to one post — the same order of checks as the database. Not time-locked. */
function deleteFate(p: Post): "delete" | "done" | "proof" {
  if (p.status !== "pending") return "done";
  if (p.proofCount > 0) return "proof";
  return "delete";
}

/** Null when Edit all can still change something; otherwise the "Locked: …" text for the row (PB-02: editing only). */
function groupLock(g: MyPostsGroupView, nowMs: number): string | null {
  if (g.posts.some((p) => !lockReason(p.status, p.publishAt, nowMs))) return null;
  if (g.posts.some((p) => p.status === "pending")) return LOCKED_SOON;
  return g.posts.every((p) => p.status === "in_progress") ? LOCKED_IN_PROGRESS : LOCKED_DONE;
}

/** My posts rows: one per group; click to see each university's post with its status.
 *  Full admins (canManage) also get Edit all / Delete (0062) and Delete selected (0063);
 *  the server and database check again (incl. the 30-minute edit lock). */
export function MyPostsList({ groups, canManage = false, everyone = false, tabLabel, nowMs }: {
  groups: MyPostsGroupView[]; canManage?: boolean; everyone?: boolean; tabLabel: string; nowMs: number;
}) {
  const [open, setOpen] = useState<Set<string>>(new Set());
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [confirm, setConfirm] = useState<{ keys: string[]; selected: boolean } | null>(null);
  const [notice, setNotice] = useState<GroupDeleteResult | null>(null);
  const toggle = (set: React.Dispatch<React.SetStateAction<Set<string>>>, k: string) =>
    set((s) => {
      const n = new Set(s);
      if (n.has(k)) n.delete(k);
      else n.add(k);
      return n;
    });

  const selectable = canManage ? groups.filter((g) => g.groupId) : [];
  const selectedGroups = selectable.filter((g) => selected.has(g.key));
  const allSelected = selectable.length > 0 && selectedGroups.length === selectable.length;
  const confirming = confirm ? groups.filter((g) => confirm.keys.includes(g.key) && g.groupId) : [];

  // Drop selections that are no longer on the page (after a delete or a tab change).
  useEffect(() => {
    setSelected((s) => {
      const keys = new Set(groups.map((g) => g.key));
      const n = new Set([...s].filter((k) => keys.has(k)));
      return n.size === s.size ? s : n;
    });
  }, [groups]);

  return (
    <>
    {notice && (
      <p
        role={notice.tone === "error" ? "alert" : "status"}
        className={`mb-3 flex items-start justify-between gap-3 rounded-xl border px-4 py-2.5 font-ui text-sm ${
          notice.tone === "error" ? "border-danger/40 bg-red-50 text-danger" : "border-green-200 bg-green-50 text-success"
        }`}
      >
        <span>
          <strong>{notice.title}</strong>
          {notice.detail && <> {notice.detail}</>}
        </span>
        <button type="button" onClick={() => setNotice(null)} aria-label="Dismiss" className="shrink-0 text-muted hover:text-ink">✕</button>
      </p>
    )}
    {selectable.length > 0 && (
      <div className="mb-3 flex flex-wrap items-center justify-between gap-3 rounded-xl border border-line bg-surface px-4 py-2.5">
        <label className="flex min-h-9 cursor-pointer items-center gap-2 font-ui text-sm text-ink">
          <input
            type="checkbox"
            checked={allSelected}
            ref={(el) => { if (el) el.indeterminate = selectedGroups.length > 0 && !allSelected; }}
            onChange={() => setSelected(allSelected ? new Set() : new Set(selectable.map((g) => g.key)))}
            className="h-4 w-4 accent-[var(--color-accent)]"
          />
          Select all on this tab ({tabLabel})
        </label>
        <div className="flex items-center gap-3">
          {selectedGroups.length > 0 && (
            <span className="font-ui text-xs text-muted">{selectedGroups.length} selected</span>
          )}
          <button
            type="button"
            disabled={selectedGroups.length === 0}
            onClick={() => setConfirm({ keys: selectedGroups.map((g) => g.key), selected: true })}
            className="rounded-full border border-line px-4 py-1.5 font-ui text-sm font-semibold text-danger transition-colors hover:border-danger disabled:cursor-not-allowed disabled:text-muted disabled:hover:border-line"
          >
            Delete selected{selectedGroups.length ? ` (${selectedGroups.length})` : ""}
          </button>
        </div>
      </div>
    )}
    <ul className="space-y-2">
      {groups.map((g) => {
        const total = g.posts.length;
        const isOpen = open.has(g.key);
        const pct = (n: number) => `${total ? (n / total) * 100 : 0}%`;
        const locked = groupLock(g, nowMs);
        const canSelect = canManage && !!g.groupId;
        return (
          <li key={g.key} className={`rounded-xl border bg-surface transition-colors hover:border-accent ${selected.has(g.key) ? "border-accent" : "border-line"}`}>
            <div className="flex items-start">
            {canSelect && (
              <label className="flex shrink-0 cursor-pointer items-start py-4 pl-4">
                <input
                  type="checkbox"
                  checked={selected.has(g.key)}
                  onChange={() => toggle(setSelected, g.key)}
                  aria-label={`Select: ${g.message}`}
                  className="mt-0.5 h-4 w-4 accent-[var(--color-accent)]"
                />
              </label>
            )}
            <button
              type="button"
              onClick={() => toggle(setOpen, g.key)}
              aria-expanded={isOpen}
              aria-controls={`grp-${g.key}`}
              className="flex min-w-0 flex-1 items-start gap-3 p-4 text-left"
            >
              <span aria-hidden className={`mt-0.5 shrink-0 font-ui text-xs text-muted transition-transform ${isOpen ? "rotate-90" : ""}`}>▶</span>
              <span className="min-w-0 flex-1">
                <span className="block truncate font-ui text-sm font-semibold text-ink">{g.message}</span>
                <span className="mt-0.5 block text-xs text-muted">
                  {[g.channel, g.contentType].filter(Boolean).join(" · ") || "—"} · Batches: {g.batches}
                </span>
                <span className="mt-0.5 block text-xs text-muted">
                  Publish {g.publishLabel} · Created {g.createdLabel}
                  {g.creatorName && <> by <span className="text-ink">{g.creatorName}</span></>}
                  {g.editedLabel && <> · Edited {g.editedLabel}</>}
                </span>
                <span className="mt-2 flex h-2 w-full overflow-hidden rounded-full bg-line" aria-hidden>
                  <span className="h-full bg-success" style={{ width: pct(g.published) }} />
                  <span className="h-full bg-danger" style={{ width: pct(g.blocked) }} />
                  <span className="h-full bg-warn/40" style={{ width: pct(g.pending) }} />
                </span>
                <span className="mt-1 block font-ui text-xs text-muted">
                  {total} {total === 1 ? "university" : "universities"} · {g.published} published · {g.blocked} blocked · {g.pending} pending
                </span>
              </span>
            </button>
            {canManage && g.groupId && (
                <div className="flex shrink-0 flex-col items-stretch gap-1.5 p-4 pl-0 sm:flex-row sm:items-center">
                  {locked ? (
                    <span className="max-w-[11rem] text-right font-ui text-xs text-muted">🔒 {locked}</span>
                  ) : (
                  <Link
                    href={`/admin/my-posts/${g.groupId}/edit${everyone ? "?who=everyone" : ""}`}
                    className="rounded-full border border-line px-3 py-1 text-center font-ui text-xs font-semibold text-ink transition-colors hover:border-accent hover:text-accent"
                  >
                    Edit all
                  </Link>
                  )}
                  <button
                    type="button"
                    onClick={() => setConfirm({ keys: [g.key], selected: false })}
                    className="rounded-full border border-line px-3 py-1 font-ui text-xs font-semibold text-danger transition-colors hover:border-danger"
                  >
                    Delete
                  </button>
                </div>
            )}
            </div>
            {isOpen && (
              <div id={`grp-${g.key}`} className="border-t border-line px-4 py-3">
                {/* The chip's colour is its status; the legend + hover / screen-reader text say it in words. */}
                <p className="mb-2 flex flex-wrap gap-x-3 gap-y-1 font-ui text-[11px] text-muted">
                  {LEGEND.filter((s) => g.posts.some((p) => p.status === s)).map((s) => (
                    <span key={s} className="inline-flex items-center gap-1">
                      <span aria-hidden className={`inline-block h-2.5 w-2.5 rounded-full ${STATUS_STYLES[s]}`} />
                      {STATUS_LABEL[s]}
                    </span>
                  ))}
                </p>
                <div className="flex flex-wrap gap-2">
                  {g.posts.map((p) => {
                    // PB-05: multi-channel posts show "Name · Pending · 1/2" (channels done / total).
                    const multi = p.channelsTotal > 1;
                    const label = (STATUS_LABEL[p.status] ?? p.status) + (multi ? `, ${p.channelsDone} of ${p.channelsTotal} channels done` : "");
                    const cls = `inline-flex items-center rounded-full px-2.5 py-1 font-ui text-xs font-medium ${STATUS_STYLES[p.status] ?? "bg-gray-100 text-gray-700"}`;
                    const body = (
                      <>
                        {p.uniName}
                        {multi && <span aria-hidden>&nbsp;· {STATUS_LABEL[p.status] ?? p.status} · {p.channelsDone}/{p.channelsTotal}</span>}
                        <span className="sr-only"> — {label}</span>
                      </>
                    );
                    return p.uniCode ? (
                      <Link
                        key={p.id}
                        href={`/u/${p.uniCode}/task/${p.id}`}
                        title={`${p.uniName} — ${label}`}
                        className={`${cls} ring-accent transition-shadow hover:ring-2 focus-visible:ring-2`}
                      >
                        {body}
                      </Link>
                    ) : (
                      <span key={p.id} title={`${p.uniName} — ${label}`} className={cls}>
                        {body}
                      </span>
                    );
                  })}
                </div>
              </div>
            )}
          </li>
        );
      })}
    </ul>
    {confirming.length > 0 && (
      <DeleteDialog
        groups={confirming}
        selected={confirm!.selected}
        onClose={() => setConfirm(null)}
        onDone={(r, wasSelected) => {
          setConfirm(null);
          if (wasSelected) setSelected(new Set());
          setNotice(r);
        }}
      />
    )}
    </>
  );
}

/** Confirm dialog for Delete (one group) and Delete selected (several): says exactly which posts will be
 *  deleted and which will be kept, and why (already done, has proof images). */
function DeleteDialog({ groups, selected, onClose, onDone }: {
  groups: MyPostsGroupView[]; selected: boolean;
  onClose: () => void; onDone: (r: GroupDeleteResult, wasSelected: boolean) => void;
}) {
  const ref = useRef<HTMLDialogElement>(null);
  const router = useRouter();
  const [busy, startBusy] = useTransition();
  useEffect(() => {
    const d = ref.current;
    if (d && !d.open) d.showModal();
  }, []);

  const many = groups.length > 1;
  const by = (fate: ReturnType<typeof deleteFate>) =>
    groups
      .map((g) => ({ g, posts: g.posts.filter((p) => deleteFate(p) === fate) }))
      .filter((x) => x.posts.length > 0);
  const willDelete = by("delete");
  const keptDone = by("done");
  const keptProof = by("proof");
  const count = (xs: { posts: Post[] }[]) => xs.reduce((n, x) => n + x.posts.length, 0);
  const nDelete = count(willDelete);

  const doDelete = () =>
    startBusy(async () => {
      const ids = groups.map((g) => g.groupId!).filter(Boolean);
      const r = selected ? await deleteSelectedPostGroups(ids) : await deletePostGroup(ids[0]);
      onDone(r, selected);
      router.refresh();
    });

  return (
    <dialog
      ref={ref}
      onClose={onClose}
      aria-labelledby="del-title"
      className="m-auto w-[min(40rem,calc(100vw-2rem))] rounded-2xl border border-line bg-surface p-0 text-ink shadow-xl backdrop:bg-black/40"
    >
      <div className="max-h-[85vh] space-y-4 overflow-y-auto p-6">
        <h2 id="del-title" className="font-display text-xl font-bold">
          {many ? `Delete ${groups.length} selected posts?` : "Delete this post?"}
        </h2>
        {!many && <p className="truncate text-sm text-muted">{groups[0].message}</p>}
        {nDelete > 0 ? (
          <Section
            tone="danger"
            title={`${nDelete} pending ${nDelete === 1 ? "post" : "posts"} will be deleted, with ${nDelete === 1 ? "its" : "their"} reminders:`}
            rows={willDelete}
            many={many}
          />
        ) : (
          <p className="font-ui text-sm font-semibold text-ink">
            Nothing can be deleted — every university&apos;s post is already done or has proof images.
          </p>
        )}
        {count(keptDone) > 0 && (
          <Section title={`${count(keptDone)} kept because ${count(keptDone) === 1 ? "it's" : "they're"} already done:`} rows={keptDone} many={many} withStatus />
        )}
        {count(keptProof) > 0 && (
          <Section title={`${count(keptProof)} kept because ${count(keptProof) === 1 ? "it has" : "they have"} proof images:`} rows={keptProof} many={many} />
        )}
        {nDelete > 0 && <p className="text-xs text-muted">This can&apos;t be undone. History records who deleted them.</p>}
        <div className="flex justify-end gap-2 pt-2">
          <button type="button" onClick={() => ref.current?.close()} disabled={busy} className="rounded-full border border-line px-4 py-2 font-ui text-sm text-ink hover:border-accent">
            {nDelete > 0 ? "Cancel" : "Close"}
          </button>
          {nDelete > 0 && (
            <button
              type="button"
              onClick={doDelete}
              disabled={busy}
              className="rounded-full bg-danger px-4 py-2 font-ui text-sm font-semibold text-white hover:opacity-90 disabled:opacity-60"
            >
              {busy ? "Deleting…" : `Delete ${nDelete}`}
            </button>
          )}
        </div>
      </div>
    </dialog>
  );
}

function Section({ title, rows, many, withStatus = false, tone }: {
  title: string; rows: { g: MyPostsGroupView; posts: Post[] }[]; many: boolean; withStatus?: boolean; tone?: "danger";
}) {
  const names = (xs: Post[]) =>
    xs.map((p) => (withStatus ? `${p.uniName} (${STATUS_LABEL[p.status] ?? p.status})` : p.uniName)).join(", ");
  return (
    <div className="text-sm">
      <p className={`font-ui font-semibold ${tone === "danger" ? "text-danger" : "text-ink"}`}>{title}</p>
      {many ? (
        <ul className="mt-1 space-y-1 text-muted">
          {rows.map(({ g, posts }) => (
            <li key={g.key}>
              <span className="text-ink">{g.message}</span> — {names(posts)}
            </li>
          ))}
        </ul>
      ) : (
        <p className="mt-1 text-muted">{names(rows[0]?.posts ?? [])}</p>
      )}
    </div>
  );
}
