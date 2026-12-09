"use client";

import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { tickChannel } from "@/app/actions";

export type ChannelTick = { channel: string; at: string | null; by: string | null };

const timeFmt = new Intl.DateTimeFormat("en-IN", { timeZone: "Asia/Kolkata", hour: "numeric", minute: "2-digit", hour12: true });
const dayFmt = new Intl.DateTimeFormat("en-IN", { timeZone: "Asia/Kolkata", day: "numeric", month: "short" });
const istDay = (d: Date) => new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Kolkata" }).format(d);

/** "6:04 pm" today, "8 Dec, 6:04 pm" on another day. */
function doneLabel(iso: string): string {
  const d = new Date(iso);
  const t = timeFmt.format(d).toLowerCase();
  return istDay(d) === istDay(new Date()) ? t : `${dayFmt.format(d)}, ${t}`;
}

/** PB-05 (0065): one tick per channel of a multi-channel post. Each tick saves at once; the database decides
 *  who may tick (this university's staff or a full admin) and locks the list once the final status is saved. */
export function ChannelChecklist({
  taskId, code, channels, ticks, canTick, lockedNote,
}: {
  taskId: string;
  code: string;
  channels: string[];
  ticks: ChannelTick[];
  canTick: boolean;          // may tick now (rights + post still pending / in progress)
  lockedNote: string | null; // why it can't be changed, shown under the list
}) {
  const router = useRouter();
  const [done, setDone] = useState(() => new Map(ticks.map((t) => [t.channel, t])));
  const [seen, setSeen] = useState(ticks);
  if (seen !== ticks) {
    setSeen(ticks);
    setDone(new Map(ticks.map((t) => [t.channel, t])));
  }
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [, startTransition] = useTransition();

  const count = channels.filter((c) => done.has(c)).length;

  async function toggle(channel: string, next: boolean) {
    setBusy(channel);
    setError(null);
    const r = await tickChannel(taskId, code, channel, next);
    setBusy(null);
    if (r.error) {
      setError(r.error);
      return;
    }
    setDone((m) => {
      const n = new Map(m);
      if (r.done) n.set(channel, { channel, at: r.at ?? new Date().toISOString(), by: null });
      else n.delete(channel);
      return n;
    });
    // The status form below re-reads which channel is still missing.
    startTransition(() => router.refresh());
  }

  return (
    <div className="mt-6 card p-5 sm:p-8">
      <div className="flex flex-wrap items-baseline justify-between gap-2">
        <h2 className="font-ui text-sm font-semibold text-ink">Channels</h2>
        <span className={`font-ui text-xs font-semibold ${count === channels.length ? "text-success" : "text-muted"}`}>
          {count} of {channels.length} channels done
        </span>
      </div>
      <p className="mt-1 font-ui text-xs text-muted">Tick each channel as soon as it&apos;s posted there. Every channel must be ticked to mark it Published.</p>
      <ul className="mt-4 divide-y divide-line rounded-xl border border-line">
        {channels.map((c) => {
          const t = done.get(c);
          return (
            <li key={c}>
              <label className={`flex min-h-11 items-center gap-3 px-4 py-2.5 ${canTick ? "cursor-pointer" : "cursor-default"}`}>
                <input
                  type="checkbox"
                  className="h-4 w-4 accent-[var(--color-accent)]"
                  checked={!!t}
                  disabled={!canTick || busy !== null}
                  onChange={(e) => toggle(c, e.target.checked)}
                />
                <span className="font-ui text-sm text-ink">{c}</span>
                <span className="ml-auto font-ui text-xs text-muted">
                  {busy === c ? "Saving…" : t ? (
                    <span className="text-success">Done {t.at ? doneLabel(t.at) : ""}{t.by ? ` · ${t.by}` : ""}</span>
                  ) : "Not done"}
                </span>
              </label>
            </li>
          );
        })}
      </ul>
      {error && <p role="alert" className="mt-3 font-ui text-sm text-danger">{error}</p>}
      {lockedNote && <p className="mt-3 font-ui text-xs text-muted">🔒 {lockedNote}</p>}
    </div>
  );
}
