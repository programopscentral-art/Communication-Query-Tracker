"use client";

import { useActionState } from "react";
import { setLinkReminders, type LinkState } from "@/app/actions";

/** "Receive reminders" for one university link — saves that link directly (full admins).
 *  Read-only admins see the state only. */
export function LinkRemindersToggle({
  boaId, universityId, teamScope, on, canEdit,
}: { boaId: string; universityId: string; teamScope: string; on: boolean; canEdit: boolean }) {
  const [state, action, pending] = useActionState<LinkState, FormData>(setLinkReminders, {});
  const badge = (
    <span className={`rounded-full px-2.5 py-0.5 font-ui text-xs font-semibold ${on ? "bg-green-100 text-success" : "bg-line-soft text-muted"}`}>
      Receive reminders: {on ? "On" : "Off"}
    </span>
  );
  if (!canEdit) return badge;
  return (
    <form action={action} className="flex flex-col items-start gap-1 sm:items-end">
      <input type="hidden" name="boa_id" value={boaId} />
      <input type="hidden" name="university_id" value={universityId} />
      <input type="hidden" name="team_scope" value={teamScope} />
      <input type="hidden" name="on" value={on ? "false" : "true"} />
      <div className="flex items-center gap-2">
        {badge}
        <button
          disabled={pending}
          className="rounded-full border border-line px-3 py-1 font-ui text-xs font-semibold text-ink hover:border-accent disabled:opacity-50"
        >
          {pending ? "Saving…" : on ? "Turn off" : "Turn on"}
        </button>
      </div>
      {state.message && <p role="status" className="font-ui text-xs text-success">{state.message}</p>}
      {state.error && <p role="alert" className="font-ui text-xs text-danger">{state.error}</p>}
    </form>
  );
}
