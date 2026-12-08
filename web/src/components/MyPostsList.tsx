"use client";

import Link from "next/link";
import { useState } from "react";
import { STATUS_LABEL, STATUS_STYLES } from "@/lib/format";

export type MyPostsGroupView = {
  key: string;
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
  posts: { id: string; status: string; uniName: string; uniCode: string | null }[];
};

/** My posts rows: one per group; click to see each university's post with its status. View only. */
export function MyPostsList({ groups }: { groups: MyPostsGroupView[] }) {
  const [open, setOpen] = useState<Set<string>>(new Set());
  const toggle = (k: string) =>
    setOpen((s) => {
      const n = new Set(s);
      if (n.has(k)) n.delete(k);
      else n.add(k);
      return n;
    });

  return (
    <ul className="space-y-2">
      {groups.map((g) => {
        const total = g.posts.length;
        const isOpen = open.has(g.key);
        const pct = (n: number) => `${total ? (n / total) * 100 : 0}%`;
        return (
          <li key={g.key} className="rounded-xl border border-line bg-surface transition-colors hover:border-accent">
            <button
              type="button"
              onClick={() => toggle(g.key)}
              aria-expanded={isOpen}
              aria-controls={`grp-${g.key}`}
              className="flex w-full items-start gap-3 p-4 text-left"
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
            {isOpen && (
              <div id={`grp-${g.key}`} className="flex flex-wrap gap-2 border-t border-line px-4 py-3">
                {g.posts.map((p) => {
                  const chip = (
                    <>
                      <span className="text-ink">{p.uniName}</span>
                      <span className={`rounded-full px-1.5 py-0.5 text-[10px] font-medium ${STATUS_STYLES[p.status] ?? "bg-gray-100 text-gray-700"}`}>
                        {STATUS_LABEL[p.status] ?? p.status}
                      </span>
                    </>
                  );
                  return p.uniCode ? (
                    <Link
                      key={p.id}
                      href={`/u/${p.uniCode}/task/${p.id}`}
                      className="inline-flex items-center gap-1.5 rounded-full border border-line bg-canvas px-2.5 py-1 font-ui text-xs transition-colors hover:border-accent"
                    >
                      {chip}
                    </Link>
                  ) : (
                    <span key={p.id} className="inline-flex items-center gap-1.5 rounded-full border border-line bg-canvas px-2.5 py-1 font-ui text-xs">
                      {chip}
                    </span>
                  );
                })}
              </div>
            )}
          </li>
        );
      })}
    </ul>
  );
}
