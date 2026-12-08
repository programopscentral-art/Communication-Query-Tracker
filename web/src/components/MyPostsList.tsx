"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useRef, useState, useTransition } from "react";
import { STATUS_LABEL, STATUS_STYLES } from "@/lib/format";
import { deletePostGroup, type GroupDeleteResult } from "@/app/post-group-actions";

export type MyPostsGroupView = {
  key: string;
  groupId: string | null; // the stored post_group_id — Edit all / Delete need it
  message: string;
  channel: string | null;
  contentType: string | null;
  batches: string;
  publishLabel: string;
  createdLabel: string;
  creatorName: string | null; // shown only in "Everyone"
  published: number;
  blocked: number;
  pending: number;
  posts: { id: string; status: string; uniName: string; uniCode: string | null; proofCount: number }[];
};

const LEGEND = ["published", "pending", "in_progress", "blocked", "restricted"];

/** My posts rows: one per group; click to see each university's post with its status.
 *  Full admins (canManage) also get Edit all / Delete (0062); the server and database check again. */
export function MyPostsList({ groups, canManage = false, everyone = false }: { groups: MyPostsGroupView[]; canManage?: boolean; everyone?: boolean }) {
  const [open, setOpen] = useState<Set<string>>(new Set());
  const [confirmKey, setConfirmKey] = useState<string | null>(null);
  const [notice, setNotice] = useState<GroupDeleteResult | null>(null);
  const confirming = groups.find((g) => g.key === confirmKey) ?? null;
  const toggle = (k: string) =>
    setOpen((s) => {
      const n = new Set(s);
      if (n.has(k)) n.delete(k);
      else n.add(k);
      return n;
    });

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
    <ul className="space-y-2">
      {groups.map((g) => {
        const total = g.posts.length;
        const isOpen = open.has(g.key);
        const pct = (n: number) => `${total ? (n / total) * 100 : 0}%`;
        return (
          <li key={g.key} className="rounded-xl border border-line bg-surface transition-colors hover:border-accent">
            <div className="flex items-start">
            <button
              type="button"
              onClick={() => toggle(g.key)}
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
                <Link
                  href={`/admin/my-posts/${g.groupId}/edit${everyone ? "?who=everyone" : ""}`}
                  className="rounded-full border border-line px-3 py-1 text-center font-ui text-xs font-semibold text-ink transition-colors hover:border-accent hover:text-accent"
                >
                  Edit all
                </Link>
                <button
                  type="button"
                  onClick={() => setConfirmKey(g.key)}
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
                    const label = STATUS_LABEL[p.status] ?? p.status;
                    const cls = `inline-flex items-center rounded-full px-2.5 py-1 font-ui text-xs font-medium ${STATUS_STYLES[p.status] ?? "bg-gray-100 text-gray-700"}`;
                    const body = (
                      <>
                        {p.uniName}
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
    {confirming && confirming.groupId && (
      <DeleteDialog
        group={confirming}
        groupId={confirming.groupId}
        onClose={() => setConfirmKey(null)}
        onDone={(r) => {
          setConfirmKey(null);
          setNotice(r);
        }}
      />
    )}
    </>
  );
}

/** Confirm dialog: says exactly which posts will be deleted and which will be kept (and why). */
function DeleteDialog({ group, groupId, onClose, onDone }: {
  group: MyPostsGroupView; groupId: string; onClose: () => void; onDone: (r: GroupDeleteResult) => void;
}) {
  const ref = useRef<HTMLDialogElement>(null);
  const router = useRouter();
  const [busy, startBusy] = useTransition();
  useEffect(() => {
    const d = ref.current;
    if (d && !d.open) d.showModal();
  }, []);

  const willDelete = group.posts.filter((p) => p.status === "pending" && p.proofCount === 0);
  const keptDone = group.posts.filter((p) => p.status !== "pending");
  const keptProof = group.posts.filter((p) => p.status === "pending" && p.proofCount > 0);
  const names = (xs: MyPostsGroupView["posts"], withStatus = false) =>
    xs.map((p) => (withStatus ? `${p.uniName} (${STATUS_LABEL[p.status] ?? p.status})` : p.uniName)).join(", ");

  const confirm = () =>
    startBusy(async () => {
      const r = await deletePostGroup(groupId);
      onDone(r);
      router.refresh();
    });

  return (
    <dialog
      ref={ref}
      onClose={onClose}
      aria-labelledby="del-title"
      className="m-auto w-[min(36rem,calc(100vw-2rem))] rounded-2xl border border-line bg-surface p-0 text-ink shadow-xl backdrop:bg-black/40"
    >
      <div className="space-y-4 p-6">
        <h2 id="del-title" className="font-display text-xl font-bold">Delete this post?</h2>
        <p className="truncate text-sm text-muted">{group.message}</p>
        {willDelete.length > 0 ? (
          <div className="text-sm">
            <p className="font-ui font-semibold text-danger">
              {willDelete.length} pending {willDelete.length === 1 ? "post" : "posts"} will be deleted, with {willDelete.length === 1 ? "its" : "their"} reminders:
            </p>
            <p className="mt-1 text-muted">{names(willDelete)}</p>
          </div>
        ) : (
          <p className="font-ui text-sm font-semibold text-ink">Nothing can be deleted — every university&apos;s post is already done or has proof images.</p>
        )}
        {keptDone.length > 0 && (
          <div className="text-sm">
            <p className="font-ui font-semibold text-ink">{keptDone.length} kept because {keptDone.length === 1 ? "it's" : "they're"} already done:</p>
            <p className="mt-1 text-muted">{names(keptDone, true)}</p>
          </div>
        )}
        {keptProof.length > 0 && (
          <div className="text-sm">
            <p className="font-ui font-semibold text-ink">{keptProof.length} kept because {keptProof.length === 1 ? "it has" : "they have"} proof images:</p>
            <p className="mt-1 text-muted">{names(keptProof)}</p>
          </div>
        )}
        {willDelete.length > 0 && <p className="text-xs text-muted">This can&apos;t be undone. History records who deleted them.</p>}
        <div className="flex justify-end gap-2 pt-2">
          <button type="button" onClick={() => ref.current?.close()} disabled={busy} className="rounded-full border border-line px-4 py-2 font-ui text-sm text-ink hover:border-accent">
            {willDelete.length > 0 ? "Cancel" : "Close"}
          </button>
          {willDelete.length > 0 && (
            <button
              type="button"
              onClick={confirm}
              disabled={busy}
              className="rounded-full bg-danger px-4 py-2 font-ui text-sm font-semibold text-white hover:opacity-90 disabled:opacity-60"
            >
              {busy ? "Deleting…" : `Delete ${willDelete.length}`}
            </button>
          )}
        </div>
      </div>
    </dialog>
  );
}
