"use client";

import { useEffect, useMemo, useRef, useState, useTransition, type Ref } from "react";
import { createStudentList, deleteStudentList, getListRows, getListUniversities, type ListRow } from "@/app/assets-actions";
import type { SavedList } from "@/lib/assetQueries";
import {
  LIST_HELP, MAX_LIST_ROWS, UNI_LOAD_ERROR, copiedAllText, listPreviewText, nameFromFile, namesForCopy, namesToUse, parseListCsv,
  unmatchedText, type ParsedList, type UniRef,
} from "@/lib/studentCsv";
import { downloadTemplate, fmtStamp, Label, pillBtn } from "./AssetBits";

const nf = (x: number) => x.toLocaleString("en-IN");
const PAGE = 200;

/** Admin → Assets → Student lists (0078): upload a saved list (read in the browser), see / delete lists. */
export function StudentLists({
  lists, usedBy, universities, canEdit, onToast, onSaved,
}: {
  lists: SavedList[];
  /** list id → codes of the dispatches using it. */
  usedBy: Record<string, string[]>;
  /** Every university a CSV may name (hidden ones included; concealed ones are never loaded). null = couldn't load. */
  universities: UniRef[] | null;
  canEdit: boolean;
  onToast: (tone: "ok" | "error", text: string) => void;
  onSaved: () => void;
}) {
  const uniName = useMemo(() => new Map((universities ?? []).map((u) => [u.id, u.name])), [universities]);
  const [viewing, setViewing] = useState<string | null>(null);
  const [deleting, setDeleting] = useState<string | null>(null);
  const [pending, start] = useTransition();
  // The university list read when this page opened (and again when a CSV names one we don't know), so neither the
  // names card nor the upload check ever uses the page's old copy. Falls back to the page's copy until it arrives.
  const [fresh, setFresh] = useState<UniRef[] | null>(null);
  const [loadFailed, setLoadFailed] = useState(false);
  const unis = fresh ?? universities;
  const namesRef = useRef<HTMLDivElement>(null);
  const [flash, setFlash] = useState(false);

  useEffect(() => {
    let alive = true;
    getListUniversities().then((r) => {
      if (!alive) return;
      if (r.ok) { setFresh(r.universities); setLoadFailed(false); } else setLoadFailed(true);
    });
    return () => { alive = false; };
  }, []);

  /** Reads the list again; null when it can't. */
  async function refresh(): Promise<UniRef[] | null> {
    const r = await getListUniversities();
    if (!r.ok) { setLoadFailed(true); return null; }
    setFresh(r.universities);
    setLoadFailed(false);
    return r.universities;
  }
  async function copy(text: string, done: string) {
    try {
      await navigator.clipboard.writeText(text);
      onToast("ok", done);
    } catch {
      onToast("error", "Couldn't copy. Select the names and copy them by hand.");
    }
  }
  /** "See the exact names": bring the names card into view and outline it briefly. */
  function showNames() {
    namesRef.current?.scrollIntoView({ behavior: "smooth", block: "nearest" });
    setFlash(true);
    setTimeout(() => setFlash(false), 1600);
  }

  return (
    <div className="mt-6 space-y-4">
      <div className={`grid items-start gap-4 ${canEdit ? "lg:grid-cols-[minmax(0,1fr)_minmax(0,22rem)]" : ""}`}>
        {canEdit && <UploadCard lists={lists} unis={unis} refresh={refresh} onShowNames={showNames} onToast={onToast} onSaved={onSaved} />}
        <NamesCard ref={namesRef} unis={unis} failed={!unis && loadFailed} flash={flash} onCopy={copy} />
      </div>

      <div className="card overflow-hidden">
        <div className="overflow-x-auto">
          <table className="w-full min-w-[820px] text-sm">
            <thead className="bg-canvas text-left font-ui text-[10px] uppercase tracking-wider text-muted">
              <tr>
                <th className="px-4 py-3">List</th><th className="px-4 py-3">Rows</th><th className="px-4 py-3">Universities</th>
                <th className="px-4 py-3">Products</th><th className="px-4 py-3">Uploaded</th><th className="px-4 py-3">Used by</th><th className="px-4 py-3" />
              </tr>
            </thead>
            <tbody className="divide-y divide-line-soft">
              {lists.map((l) => {
                const rows = l.counts.reduce((t, c) => t + c.students, 0);
                const unis = [...new Set(l.counts.map((c) => c.university_id))].map((id) => uniName.get(id) ?? "—").sort((a, b) => a.localeCompare(b));
                const products = [...new Set(l.counts.map((c) => c.product))];
                const used = usedBy[l.id] ?? [];
                return (
                  <tr key={l.id} className="align-top">
                    <td className="px-4 py-3">
                      <p className="font-ui font-semibold text-ink">{l.name}</p>
                      {l.file_name && <p className="font-ui text-xs text-muted">{l.file_name}</p>}
                    </td>
                    <td className="px-4 py-3 font-ui text-ink">{nf(rows)}</td>
                    <td className="px-4 py-3 font-ui text-xs text-ink">{unis.join(", ")}</td>
                    <td className="px-4 py-3 font-ui text-xs text-ink">{products.join(", ")}</td>
                    <td className="px-4 py-3 font-ui text-xs text-muted">{l.uploaded_by_name}<br />{fmtStamp(l.uploaded_at)}</td>
                    <td className="px-4 py-3 font-ui text-xs text-ink">{used.length ? used.join(", ") : <span className="text-muted">—</span>}</td>
                    <td className="px-4 py-3">
                      <div className="flex flex-wrap justify-end gap-2">
                        <button type="button" className={pillBtn} onClick={() => setViewing(viewing === l.id ? null : l.id)} aria-expanded={viewing === l.id}>
                          {viewing === l.id ? "Hide" : "View"}
                        </button>
                        {canEdit && (
                          <button type="button" onClick={() => setDeleting(l.id)}
                            className="rounded-full border border-red-200 px-3.5 py-2 font-ui text-xs font-semibold text-danger hover:bg-red-50">Delete</button>
                        )}
                      </div>
                      {deleting === l.id && (
                        <div className="mt-2 rounded-xl border border-red-200 bg-red-50 p-3 text-left">
                          <p className="font-ui text-xs text-red-900">
                            Delete &ldquo;{l.name}&rdquo;? It can&rsquo;t be picked for new dispatches any more.
                            {used.length ? ` ${used.join(", ")} keep${used.length === 1 ? "s" : ""} its students and marks.` : ""} This can&rsquo;t be undone.
                          </p>
                          <div className="mt-2 flex gap-2">
                            <button type="button" disabled={pending}
                              onClick={() => start(async () => {
                                const r = await deleteStudentList({ id: l.id });
                                if (r.ok) { onToast("ok", r.message); setDeleting(null); if (viewing === l.id) setViewing(null); onSaved(); } else onToast("error", r.error);
                              })}
                              className="rounded-full bg-danger px-3.5 py-1.5 font-ui text-xs font-semibold text-white disabled:opacity-60">{pending ? "Deleting…" : "Delete"}</button>
                            <button type="button" onClick={() => setDeleting(null)} className="rounded-full border border-line bg-white px-3.5 py-1.5 font-ui text-xs font-semibold text-ink">Keep it</button>
                          </div>
                        </div>
                      )}
                    </td>
                  </tr>
                );
              })}
              {!lists.length && (
                <tr><td colSpan={7} className="px-4 py-10 text-center font-ui text-sm text-muted">No student lists yet.{canEdit ? " Upload one above." : ""}</td></tr>
              )}
            </tbody>
          </table>
        </div>
      </div>

      {viewing && <ListView key={viewing} list={lists.find((l) => l.id === viewing)!} onClose={() => setViewing(null)} />}
    </div>
  );
}

/** "University names for the CSV (N)": always visible; the exact names to type in the University column. */
function NamesCard({ ref, unis, failed, flash, onCopy }: {
  ref: Ref<HTMLDivElement>; unis: UniRef[] | null; failed: boolean; flash: boolean;
  onCopy: (text: string, done: string) => void;
}) {
  const names = namesToUse(unis ?? []);
  return (
    <div ref={ref} className={`card flex flex-col p-5 transition-shadow sm:p-6 ${flash ? "ring-2 ring-accent" : ""}`}>
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div>
          <h2 className="font-display text-lg font-extrabold text-ink">University names for the CSV ({names.length})</h2>
          <p className="mt-1 font-ui text-xs text-muted">Use these names exactly in the University column.</p>
        </div>
        <button type="button" className={pillBtn} disabled={!names.length}
          onClick={() => onCopy(namesForCopy(unis ?? []), copiedAllText(names.length))}>Copy all names</button>
      </div>
      {failed ? (
        <p className="mt-3 rounded-xl border border-red-200 bg-red-50 px-4 py-3 font-ui text-sm text-red-900">{UNI_LOAD_ERROR}</p>
      ) : !unis ? (
        <p className="mt-3 font-ui text-sm text-muted">Loading…</p>
      ) : (
        <ul className="mt-3 max-h-80 overflow-y-auto rounded-xl border border-line p-1.5 font-ui text-sm" aria-label="University names">
          {names.map((u) => (
            <li key={u.id}>
              <button type="button" onClick={() => onCopy(u.name, `Copied ${u.name}.`)} title="Copy this name"
                className="w-full rounded px-2 py-1 text-left text-ink hover:bg-canvas hover:text-accent">
                {u.name} <span className="text-muted">· {u.code}</span>
              </button>
            </li>
          ))}
        </ul>
      )}
      <p className="mt-2 font-ui text-[11px] text-muted">Click a name to copy it. The code (grey) works in the CSV too.</p>
    </div>
  );
}

function UploadCard({ lists, unis, refresh, onShowNames, onToast, onSaved }: {
  lists: SavedList[]; unis: UniRef[] | null; refresh: () => Promise<UniRef[] | null>; onShowNames: () => void;
  onToast: (tone: "ok" | "error", text: string) => void; onSaved: () => void;
}) {
  const fileRef = useRef<HTMLInputElement>(null);
  const [file, setFile] = useState<string | null>(null);
  const [name, setName] = useState("");
  const [parsed, setParsed] = useState<ParsedList | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [pending, start] = useTransition();

  const clean = name.trim().replace(/\s+/g, " ");
  const taken = !!clean && lists.some((l) => l.name.toLowerCase() === clean.toLowerCase());
  const canSave = !!parsed && !parsed.unmatched.length && !!clean && clean.length <= 100 && !taken && !pending;

  async function choose(f: File | undefined) {
    if (!f) return;
    setError(null);
    setParsed(null);
    setFile(f.name);
    setName(nameFromFile(f.name));
    const text = await f.text();
    const list = unis ?? (await refresh());
    if (!list) { setError(UNI_LOAD_ERROR); return; }
    let r = parseListCsv(text, list);
    // Unknown universities: read the list again before refusing (a university added, renamed or revealed since).
    if (!("error" in r) && r.unmatched.length) {
      const again = await refresh();
      if (again) r = parseListCsv(text, again);
    }
    if ("error" in r) setError(r.error);
    else setParsed(r);
  }

  function reset() {
    setFile(null); setName(""); setParsed(null); setError(null);
    if (fileRef.current) fileRef.current.value = "";
  }
  function save() {
    if (!parsed || !canSave) return;
    start(async () => {
      const r = await createStudentList({ name: clean, file, rows: parsed.rows });
      if (r.ok) { onToast("ok", r.message); reset(); onSaved(); } else onToast("error", r.error);
    });
  }

  return (
    <div className="card p-5 sm:p-6">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h2 className="font-display text-lg font-extrabold text-ink">Upload a student list</h2>
          <p className="mt-1 max-w-3xl font-ui text-xs text-muted">{LIST_HELP}</p>
        </div>
        <button type="button" onClick={downloadTemplate} className={pillBtn}>⬇ CSV template</button>
      </div>

      <div className="mt-4 grid gap-4 sm:grid-cols-[minmax(0,1fr)_auto] sm:items-end">
        <label className="block">
          <Label>List name</Label>
          <input className={`filter-input mt-1 w-full ${taken ? "border-red-400" : ""}`} maxLength={100} value={name} disabled={pending}
            placeholder="e.g. GRIT 2025" onChange={(e) => setName(e.target.value)} />
        </label>
        <div className="flex flex-wrap items-center gap-2">
          <input ref={fileRef} type="file" accept=".csv,text/csv" className="hidden" onChange={(e) => choose(e.target.files?.[0])} />
          <button type="button" disabled={pending} onClick={() => fileRef.current?.click()}
            className="rounded-full border border-line px-4 py-2.5 font-ui text-sm font-semibold text-ink hover:border-accent hover:text-accent">
            {file ? "Choose another CSV" : "Choose CSV"}
          </button>
          {file && <span className="font-ui text-xs text-muted">{file}</span>}
        </div>
      </div>
      {taken && <p className="mt-1.5 font-ui text-xs text-danger">A list called &ldquo;{clean}&rdquo; already exists. Use a new name, e.g. &ldquo;{clean} v2&rdquo;.</p>}

      {error && <p className="mt-3 rounded-xl border border-red-200 bg-red-50 px-4 py-3 font-ui text-sm text-red-900">{error}</p>}
      {parsed && (
        <div className="mt-3 space-y-3">
          <p className="font-ui text-sm text-ink">{listPreviewText(parsed)}</p>
          {!!parsed.unmatched.length && (
            <p className="rounded-xl border border-red-200 bg-red-50 px-4 py-3 font-ui text-sm text-red-900">
              {unmatchedText(parsed)}{" "}
              <button type="button" onClick={onShowNames} className="font-semibold underline hover:no-underline">See the exact names</button>
            </p>
          )}
          <div className="overflow-x-auto rounded-xl border border-line">
            <table className="w-full min-w-[560px] text-sm">
              <thead className="bg-canvas text-left font-ui text-[10px] uppercase tracking-wider text-muted">
                <tr><th className="px-3 py-2">NIAT ID</th><th className="px-3 py-2">Name</th><th className="px-3 py-2">Batch</th><th className="px-3 py-2">University</th><th className="px-3 py-2">Product</th></tr>
              </thead>
              <tbody className="divide-y divide-line-soft font-ui">
                {parsed.preview.map((p, i) => (
                  <tr key={i}><td className="px-3 py-1.5">{p.niat_id}</td><td className="px-3 py-1.5">{p.name}</td><td className="px-3 py-1.5">{p.batch || "—"}</td><td className="px-3 py-1.5">{p.university}</td><td className="px-3 py-1.5">{p.product}</td></tr>
                ))}
              </tbody>
            </table>
          </div>
          <div className="flex flex-wrap items-center gap-3">
            <button type="button" onClick={save} disabled={!canSave}
              className="rounded-full bg-accent px-5 py-2.5 font-ui text-sm font-semibold text-white hover:bg-accent-2 disabled:opacity-50">
              {pending ? "Saving…" : `Save list (${nf(parsed.rows.length)} rows)`}
            </button>
            <button type="button" onClick={reset} disabled={pending} className="font-ui text-sm font-semibold text-muted hover:text-ink">Clear</button>
          </div>
        </div>
      )}
      <p className="mt-3 font-ui text-[11px] text-muted">Up to {nf(MAX_LIST_ROWS)} rows. The file is read in your browser; only the rows are saved.</p>
    </div>
  );
}

function ListView({ list, onClose }: { list: SavedList; onClose: () => void }) {
  const [rows, setRows] = useState<ListRow[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [q, setQ] = useState("");
  const [limit, setLimit] = useState(PAGE);
  useEffect(() => {
    let alive = true;
    getListRows(list.id).then((r) => {
      if (!alive) return;
      if (r.ok) setRows(r.rows); else setError(r.error);
    });
    return () => { alive = false; };
  }, [list.id]);
  const k = q.trim().toLowerCase();
  const shown = !rows ? [] : k ? rows.filter((r) => [r.niat_id, r.name, r.batch ?? "", r.university, r.product].some((x) => x.toLowerCase().includes(k))) : rows;

  return (
    <div className="card p-5 sm:p-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h3 className="font-display text-lg font-extrabold text-ink">{list.name}</h3>
        <button type="button" onClick={onClose} className="font-ui text-sm font-semibold text-muted hover:text-ink">✕ Close</button>
      </div>
      {error ? <p className="mt-3 font-ui text-sm text-danger">{error}</p> : !rows ? <p className="mt-3 font-ui text-sm text-muted">Loading…</p> : (
        <>
          <input className="filter-input mt-3 w-full sm:w-96" placeholder="Search NIAT ID, name, batch, university, product…" value={q}
            onChange={(e) => { setQ(e.target.value); setLimit(PAGE); }} />
          <p className="mt-2 font-ui text-xs text-muted">{k ? `${nf(shown.length)} of ${nf(rows.length)} rows` : `${nf(rows.length)} rows`}</p>
          <div className="mt-2 overflow-x-auto rounded-xl border border-line">
            <table className="w-full min-w-[640px] text-sm">
              <thead className="bg-canvas text-left font-ui text-[10px] uppercase tracking-wider text-muted">
                <tr><th className="px-3 py-2">NIAT ID</th><th className="px-3 py-2">Name</th><th className="px-3 py-2">Batch</th><th className="px-3 py-2">University</th><th className="px-3 py-2">Product</th></tr>
              </thead>
              <tbody className="divide-y divide-line-soft font-ui">
                {shown.slice(0, limit).map((r, i) => (
                  <tr key={i}><td className="px-3 py-1.5">{r.niat_id}</td><td className="px-3 py-1.5">{r.name}</td><td className="px-3 py-1.5">{r.batch || "—"}</td><td className="px-3 py-1.5">{r.university}</td><td className="px-3 py-1.5">{r.product}</td></tr>
                ))}
                {!shown.length && <tr><td colSpan={5} className="px-3 py-6 text-center text-muted">No rows match.</td></tr>}
              </tbody>
            </table>
          </div>
          {shown.length > limit && (
            <button type="button" onClick={() => setLimit((x) => x + PAGE)} className={`mt-3 ${pillBtn}`}>Show more ({nf(shown.length - limit)} left)</button>
          )}
        </>
      )}
    </div>
  );
}
