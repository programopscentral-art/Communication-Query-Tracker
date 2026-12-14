/** A post's fields that can't change after creation (since 0073: universities and team), shown read-only on the edit pages. */
export const READ_ONLY_HINT = "To change these, delete the post and create it again.";

export function ReadOnlyPostFields({ rows }: { rows: [label: string, value: string | null | undefined, note?: string][] }) {
  return (
    <div className="rounded-xl border border-line bg-canvas p-4">
      <p className="font-ui text-xs font-semibold text-ink">🔒 Read-only after creation</p>
      <p className="mt-0.5 font-ui text-xs text-muted">{READ_ONLY_HINT}</p>
      <dl className="mt-3 grid gap-x-4 gap-y-3 sm:grid-cols-2">
        {rows.map(([label, value, note]) => (
          <div key={label} className="min-w-0">
            <dt className="font-ui text-[10px] uppercase tracking-wider text-muted">{label}</dt>
            <dd className="mt-0.5 whitespace-pre-wrap break-words text-sm text-ink">
              {value || "—"}
              {note && <span className="ml-1 font-ui text-xs text-warn">({note})</span>}
            </dd>
          </div>
        ))}
      </dl>
    </div>
  );
}
