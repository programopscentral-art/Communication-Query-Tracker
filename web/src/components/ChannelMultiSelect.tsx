"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { addOption } from "@/app/actions";
import type { Opt } from "@/components/DynamicSelect";
import { isCombinedChannelName, ONE_CHANNEL_MESSAGE } from "@/lib/channels";

/** Channels picker (PB-05, 0065) for + New, single edit and Edit all: one checkbox per channel, several allowed.
 *  Submits one hidden `channels` input per checked channel (in the list's order); nothing checked = no channel. */
export function ChannelMultiSelect({ options, defaultValue }: { options: Opt[]; defaultValue?: string[] | null }) {
  const initial = defaultValue ?? [];
  const [opts, setOpts] = useState<Opt[]>(() => {
    // keep a stored value that isn't in the list (e.g. typed in the sheet) visible and selectable
    const extra = initial.filter((v) => !options.some((o) => o.value === v));
    return [...options, ...extra.map((v) => ({ value: v, label: v }))];
  });
  const [selected, setSelected] = useState<Set<string>>(new Set(initial));
  const [adding, setAdding] = useState(false);
  const [text, setText] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const router = useRouter();

  const toggle = (v: string) =>
    setSelected((s) => {
      const n = new Set(s);
      if (n.has(v)) n.delete(v);
      else n.add(v);
      return n;
    });

  async function addChannel() {
    const v = text.trim();
    if (!v) return;
    // 0070: one channel per entry — say so here instead of a server error (the server and database check too)
    if (isCombinedChannelName(v)) {
      setError(ONE_CHANNEL_MESSAGE);
      return;
    }
    setError(null);
    setBusy(true);
    try {
      const opt = await addOption("channel", v);
      setOpts((p) => (p.some((o) => o.value === opt.value) ? p : [...p, opt]));
      setSelected((s) => new Set(s).add(opt.value));
      setText("");
      setAdding(false);
      router.refresh();
    } catch (e) {
      alert(e instanceof Error ? e.message : "Failed to add");
    } finally {
      setBusy(false);
    }
  }

  const submitted = opts.map((o) => o.value).filter((v) => selected.has(v));

  return (
    <div className="rounded-xl border border-line bg-canvas p-3">
      {submitted.map((v) => (
        <input key={v} type="hidden" name="channels" value={v} />
      ))}
      <div className="mb-2 flex items-center justify-between gap-2">
        <span className="font-ui text-xs text-muted">
          {submitted.length === 0 ? "None selected" : `${submitted.length} selected`}
          {submitted.length > 1 && " — staff tick each one as they publish it"}
        </span>
        {!adding && (
          <button type="button" onClick={() => setAdding(true)} className="font-ui text-xs font-semibold text-accent hover:underline">
            ＋ Add channel
          </button>
        )}
      </div>
      {adding && (
        <div className="mb-2">
          <div className="flex gap-2">
            <input
              autoFocus
              value={text}
              onChange={(e) => { setText(e.target.value); setError(null); }}
              aria-invalid={error ? true : undefined}
              aria-describedby={error ? "add-channel-error" : undefined}
              onKeyDown={(e) => e.key === "Enter" && (e.preventDefault(), addChannel())}
              placeholder="New channel, e.g. Instagram…"
              className="filter-input w-full"
            />
            <button type="button" onClick={addChannel} disabled={busy} className="rounded-lg bg-accent px-3 py-2 font-ui text-sm font-semibold text-white disabled:opacity-60">
              {busy ? "…" : "Add"}
            </button>
            <button type="button" onClick={() => { setAdding(false); setText(""); setError(null); }} className="rounded-lg border border-line px-3 py-2 font-ui text-sm text-muted">
              Cancel
            </button>
          </div>
          {error && (
            <p id="add-channel-error" role="alert" className="mt-1 font-ui text-xs text-danger">
              {error}
            </p>
          )}
        </div>
      )}
      <div className="grid gap-1 rounded-lg border border-line bg-surface p-1 sm:grid-cols-2">
        {opts.map((o) => (
          <label key={o.value} className="flex min-h-10 cursor-pointer items-center gap-2 rounded-md px-2 py-1.5 hover:bg-canvas">
            <input
              type="checkbox"
              checked={selected.has(o.value)}
              onChange={() => toggle(o.value)}
              className="h-4 w-4 accent-[var(--color-accent)]"
            />
            <span className="font-ui text-sm text-ink">{o.label}</span>
          </label>
        ))}
      </div>
    </div>
  );
}
