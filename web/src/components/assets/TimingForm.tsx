"use client";

import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { saveAssetTiming } from "@/app/assets-actions";
import { hourInQuiet, hourLabel, istToday, timingPreview, timingProblem, type AssetTiming } from "@/lib/assets";
import { Toast, fmtStamp, useToast } from "./AssetBits";

const HOURS = Array.from({ length: 24 }, (_, h) => h);

/** Settings → Assets reminders (0075). Read-only admins see it disabled; the database refuses them anyway. */
export function TimingForm({
  initial, quietStart, quietEnd, canEdit, updatedByName, updatedAt,
}: {
  initial: AssetTiming;
  quietStart: string;
  quietEnd: string;
  canEdit: boolean;
  updatedByName: string | null;
  updatedAt: string | null;
}) {
  const router = useRouter();
  const { toast, show, clear } = useToast();
  const [pending, start] = useTransition();
  const [hour, setHour] = useState(initial.remindHour);
  const [remind, setRemind] = useState(String(initial.remindDays));
  const [escalate, setEscalate] = useState(String(initial.escalateDays));
  const t: AssetTiming = { remindHour: hour, remindDays: Number(remind), escalateDays: Number(escalate) };
  const problem = timingProblem(t, quietStart, quietEnd);

  const save = () => {
    if (problem) { show("error", problem); return; }
    start(async () => {
      const res = await saveAssetTiming(t);
      if (res.ok) { show("ok", res.message); router.refresh(); } else show("error", res.error);
    });
  };

  return (
    <div className="card mt-6 p-5 sm:p-6">
      <fieldset disabled={!canEdit || pending} className="grid gap-5 disabled:opacity-80">
        <label className="block">
          <span className="font-ui text-sm font-semibold text-ink">Reminder time</span>
          <select className="filter-input mt-1.5 w-full sm:w-60" value={hour} onChange={(e) => setHour(Number(e.target.value))}>
            {HOURS.map((h) => {
              const quiet = hourInQuiet(h, quietStart, quietEnd);
              return <option key={h} value={h} disabled={quiet}>{hourLabel(h)}{quiet ? " (quiet hours)" : ""}</option>;
            })}
          </select>
          <span className="mt-1 block font-ui text-xs text-muted">IST. Quiet hours ({quietStart}–{quietEnd}) can&apos;t be picked.</span>
        </label>

        <label className="block">
          <span className="font-ui text-sm font-semibold text-ink">Remind after</span>
          <span className="mt-1.5 flex items-center gap-2">
            <input type="number" min={1} max={7} step={1} inputMode="numeric" className="filter-input w-24" value={remind} onChange={(e) => setRemind(e.target.value)} />
            <span className="font-ui text-sm text-muted">day(s) after the expected date</span>
          </span>
          <span className="mt-1 block font-ui text-xs text-muted">1 to 7. Tags the receivers ticked on the dispatch.</span>
        </label>

        <label className="block">
          <span className="font-ui text-sm font-semibold text-ink">Escalate after</span>
          <span className="mt-1.5 flex items-center gap-2">
            <input type="number" min={2} max={14} step={1} inputMode="numeric" className="filter-input w-24" value={escalate} onChange={(e) => setEscalate(e.target.value)} />
            <span className="font-ui text-sm text-muted">day(s) after the expected date</span>
          </span>
          <span className="mt-1 block font-ui text-xs text-muted">2 to 14. Tags the university&apos;s PM and COS.</span>
        </label>

        <p className="rounded-xl border border-blue-200 bg-blue-50 px-4 py-3 font-ui text-sm text-blue-900" aria-live="polite">
          {problem ?? timingPreview(t, istToday())}
        </p>

        {canEdit && (
          <div>
            <button type="button" onClick={save}
              className="rounded-full bg-ink px-5 py-2.5 font-ui text-sm font-semibold text-white hover:bg-accent disabled:opacity-60">
              {pending ? "Saving…" : "Save"}
            </button>
          </div>
        )}
      </fieldset>
      <p className="mt-5 font-ui text-xs text-muted">
        {updatedAt ? `Last changed by ${updatedByName ?? "an admin"}, ${fmtStamp(updatedAt)}` : "Not changed yet (default settings)."}
      </p>
      <Toast t={toast} onClose={clear} />
    </div>
  );
}
