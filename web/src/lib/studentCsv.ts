// Assets student lists (0078) — pure helpers: reading a saved-list CSV (in the browser; the raw file is never
// uploaded), the template, product-name matching, and the per-product student views. No database, no network.

export const MAX_LIST_ROWS = 20000;
export type StudentStatus = "given" | "not_given" | null;
/** One student on a dispatch, for one product line (asset_students). */
export type StudentRow = {
  id: string; item_id: string; niat_id: string; name: string; batch: string | null; status: StudentStatus;
  remarks: string | null; marked_by: string | null; marked_at: string | null;
};
export type StudentCounts = { total: number; given: number; not_given: number };
export type ItemCounts = StudentCounts & { item_id: string };

/** A university the CSV may name (concealed ones are never passed in; hidden ones still match). */
export type UniRef = { id: string; name: string; code: string; hidden?: boolean };

/** Shown when the university list can't be read (instead of an empty list that would make every row "unmatched"). */
export const UNI_LOAD_ERROR = "Couldn't load the university list. Reload the page.";

/** The names to offer for copying: not hidden, A–Z. */
export function namesToUse(unis: UniRef[]): UniRef[] {
  return unis.filter((u) => !u.hidden).sort((a, b) => a.name.localeCompare(b.name, "en", { sensitivity: "base" }));
}
/** "Copy all names": one per line, ready to paste into a spreadsheet column. */
export const namesForCopy = (unis: UniRef[]) => namesToUse(unis).map((u) => u.name).join("\n");
export const copiedAllText = (n: number) => `Copied ${n} university name${n === 1 ? "" : "s"}.`;
/** One cleaned row, as sent to student_list_create: [NIAT ID, name, batch, university (as written), product]. */
export type ListRowIn = [string, string, string, string, string];
export type ParsedList = {
  rows: ListRowIn[];
  skipped: number;
  duplicates: number;
  /** [university name, rows] in first-seen order (matched universities only). */
  byUniversity: [string, number][];
  /** [product, rows] in first-seen order. */
  byProduct: [string, number][];
  /** [value as written, rows] for universities that don't match PingBoard. */
  unmatched: [string, number][];
  /** First 5 rows for the preview, with the matched university's name. */
  preview: { niat_id: string; name: string; batch: string; university: string; product: string }[];
};

export const CSV_ERRORS = {
  columns: "The CSV needs Name, NIAT ID, University and Product columns (Batch is optional).",
  empty: "No valid rows found.",
  tooMany: "That's more than 20,000 rows.",
  long: "A NIAT ID, name, batch or product in the CSV is too long (ID 100, name 200, batch 100, product 200 characters).",
} as const;

export const TEMPLATE_NAME = "student-list-template.csv";
export const TEMPLATE_CSV =
  "Name,NIAT ID,Batch,University,Product\r\n" +
  "Aarav Sharma,NIAT2025001,2025,KKH,Winner trophy\r\n" +
  "Aarav Sharma,NIAT2025001,2025,KKH,GRIT T-shirt\r\n";

export const LIST_HELP =
  "Columns: Name, NIAT ID, Batch, University, Product (the product name). One row per student per product: a student getting two products has two rows. University must match PingBoard (e.g. KKH, CDU, AMET University). Lists can't be edited: for changes, upload a new list.";

/** RFC 4180-style CSV: quoted fields (with commas, quotes "" and line breaks), CRLF / LF / CR, a leading BOM.
 *  Comma-separated; a file whose first line has semicolons and no commas is read as semicolon-separated. */
export function parseCsv(text: string): string[][] {
  const s = text.replace(/^\uFEFF/, "");
  const firstLine = s.slice(0, s.search(/\r|\n|$/));
  const sep = !firstLine.includes(",") && firstLine.includes(";") ? ";" : ",";
  const rows: string[][] = [];
  let row: string[] = [];
  let field = "";
  let quoted = false;
  for (let i = 0; i < s.length; i++) {
    const ch = s[i];
    if (quoted) {
      if (ch === '"') {
        if (s[i + 1] === '"') { field += '"'; i++; } else quoted = false;
      } else field += ch;
    } else if (ch === '"' && field === "") quoted = true;
    else if (ch === sep) { row.push(field); field = ""; }
    else if (ch === "\r" || ch === "\n") {
      if (ch === "\r" && s[i + 1] === "\n") i++;
      row.push(field); rows.push(row); row = []; field = "";
    } else field += ch;
  }
  if (field !== "" || row.length) { row.push(field); rows.push(row); }
  return rows;
}

const norm = (h: string) => h.toLowerCase().replace(/[^a-z0-9]/g, "");
// Header names accepted per column, best first (compared without case, spaces or punctuation).
const NAME_HEADERS = ["name", "studentname", "fullname"];
const ID_HEADERS = ["niatid", "id", "idno", "studentid", "rollnumber", "rollno", "regno", "registrationnumber", "registrationno", "enrolment", "enrollment", "enrolmentno", "enrollmentno", "enrolmentnumber", "enrollmentnumber"];
const BATCH_HEADERS = ["batch", "section", "year"];
const UNI_HEADERS = ["university", "campus", "college"];
const PRODUCT_HEADERS = ["product", "productname", "item", "itemname"];
function findColumn(headers: string[], names: string[]): number {
  for (const n of names) {
    const i = headers.indexOf(n);
    if (i >= 0) return i;
  }
  return -1;
}
const tidy = (s: string) => s.trim().replace(/\s+/g, " ");
const uniKey = (s: string) => tidy(s).toLowerCase();

/** University text → PingBoard university: its name first, then its short code; ignoring case and extra spaces.
 *  Same rule as the database's student_list_university(). */
export function matchUniversity(text: string, unis: UniRef[]): UniRef | null {
  const k = uniKey(text);
  if (!k) return null;
  return unis.find((u) => uniKey(u.name) === k) ?? unis.find((u) => u.code.trim().toLowerCase() === k) ?? null;
}

/** Reads a saved-list CSV. Rows missing Name / NIAT ID / University / Product are skipped (blank lines aren't
 *  counted); duplicates (same NIAT ID + product, any case) keep the first; a product's spelling = its first
 *  spelling. Returns the list (with unmatched universities listed, not dropped) or the error to show. */
export function parseListCsv(text: string, unis: UniRef[]): ParsedList | { error: string } {
  const all = parseCsv(text);
  const headerAt = all.findIndex((r) => r.some((c) => c.trim()));
  if (headerAt < 0) return { error: CSV_ERRORS.columns };
  const headers = all[headerAt].map(norm);
  const col = {
    name: findColumn(headers, NAME_HEADERS), id: findColumn(headers, ID_HEADERS), batch: findColumn(headers, BATCH_HEADERS),
    uni: findColumn(headers, UNI_HEADERS), product: findColumn(headers, PRODUCT_HEADERS),
  };
  if (col.name < 0 || col.id < 0 || col.uni < 0 || col.product < 0) return { error: CSV_ERRORS.columns };

  const seen = new Set<string>();
  const productSpelling = new Map<string, string>();
  const rows: ListRowIn[] = [];
  const byUni = new Map<string, number>();
  const byProduct = new Map<string, number>();
  const unmatched = new Map<string, number>();
  const preview: ParsedList["preview"] = [];
  let skipped = 0;
  let duplicates = 0;
  for (const r of all.slice(headerAt + 1)) {
    if (!r.some((c) => c.trim())) continue;
    const id = (r[col.id] ?? "").trim();
    const name = tidy(r[col.name] ?? "");
    const batch = col.batch >= 0 ? (r[col.batch] ?? "").trim() : "";
    const uniText = tidy(r[col.uni] ?? "");
    let product = tidy(r[col.product] ?? "");
    if (!id || !name || !uniText || !product) { skipped++; continue; }
    const pk = product.toLowerCase();
    const key = `${id.toUpperCase()}\u0000${pk}`;
    if (seen.has(key)) { duplicates++; continue; }
    seen.add(key);
    if (id.length > 100 || name.length > 200 || batch.length > 100 || product.length > 200) return { error: CSV_ERRORS.long };
    if (!productSpelling.has(pk)) productSpelling.set(pk, product);
    product = productSpelling.get(pk)!;
    rows.push([id, name, batch, uniText, product]);
    const u = matchUniversity(uniText, unis);
    if (u) byUni.set(u.name, (byUni.get(u.name) ?? 0) + 1);
    else unmatched.set(uniText, (unmatched.get(uniText) ?? 0) + 1);
    byProduct.set(product, (byProduct.get(product) ?? 0) + 1);
    if (preview.length < 5) preview.push({ niat_id: id, name, batch, university: u?.name ?? uniText, product });
  }
  if (!rows.length) return { error: CSV_ERRORS.empty };
  if (rows.length > MAX_LIST_ROWS) return { error: CSV_ERRORS.tooMany };
  return { rows, skipped, duplicates, byUniversity: [...byUni], byProduct: [...byProduct], unmatched: [...unmatched], preview };
}

const n = (x: number) => x.toLocaleString("en-IN");
const plural = (x: number, one: string, many = `${one}s`) => `${n(x)} ${x === 1 ? one : many}`;
/** "KKH 40 · AMET University 6" */
export const countsLine = (xs: [string, number][]) => xs.map(([k, v]) => `${k} ${n(v)}`).join(" · ");

/** The preview sentence under a parsed list. */
export function listPreviewText(p: ParsedList): string {
  return [
    `${plural(p.rows.length, "row")}.`,
    p.byUniversity.length ? `By university: ${countsLine(p.byUniversity)}.` : "",
    `By product: ${countsLine(p.byProduct)}.`,
    p.skipped ? `${plural(p.skipped, "row")} skipped (missing name, NIAT ID, university or product).` : "",
    p.duplicates ? `${plural(p.duplicates, "duplicate row")} (same NIAT ID and product) removed.` : "",
  ].filter(Boolean).join(" ");
}
/** Red box text when universities don't match. */
export function unmatchedText(p: ParsedList): string {
  return `Fix the CSV first. These universities don't match PingBoard: ${p.unmatched.map(([u, c]) => `"${u}" (${plural(c, "row")})`).join(", ")}`;
}
/** List name prefilled from the file name: "GRIT 2025.csv" → "GRIT 2025". */
export function nameFromFile(file: string): string {
  return tidy(file.replace(/\.[^.]*$/, "").replace(/[_]+/g, " ")).slice(0, 100);
}

// ── Product matching (dispatch line ⇄ list product) ─────────────────────────
/** Compare ignoring case, spaces, punctuation and simple plurals: trophies ↔ trophy, bags ↔ bag, boxes ↔ box. */
export function productKey(s: string): string {
  return s.toLowerCase().split(/[^a-z0-9]+/).filter(Boolean).map(singular).join("");
}
function singular(w: string): string {
  if (w.length > 3 && w.endsWith("ies")) return `${w.slice(0, -3)}y`;
  if (w.length > 3 && /(s|x|z|ch|sh)es$/.test(w)) return w.slice(0, -2);
  if (w.length > 2 && w.endsWith("s") && !w.endsWith("ss")) return w.slice(0, -1);
  return w;
}
/** The list product a dispatch line's name matches, or null. */
export function autoMatch(lineName: string, products: string[]): string | null {
  const k = productKey(lineName);
  if (!k) return null;
  return products.find((p) => productKey(p) === k) ?? null;
}

// ── Students on a dispatch ──────────────────────────────────────────────────
export function countsOf(rows: Pick<StudentRow, "status">[]): StudentCounts {
  return {
    total: rows.length,
    given: rows.filter((s) => s.status === "given").length,
    not_given: rows.filter((s) => s.status === "not_given").length,
  };
}
export function sumCounts(xs: StudentCounts[]): StudentCounts {
  return xs.reduce((t, c) => ({ total: t.total + c.total, given: t.given + c.given, not_given: t.not_given + c.not_given }), { total: 0, given: 0, not_given: 0 });
}
/** "Winner trophies 3/10 · GRIT T-shirt 20/30" (product lines with students, in item order). */
export function perProductLine(items: { id: string; name: string }[], counts: ItemCounts[]): string {
  return items.flatMap((i) => {
    const c = counts.find((x) => x.item_id === i.id);
    return c?.total ? [`${i.name} ${n(c.given)}/${n(c.total)}`] : [];
  }).join(" · ");
}

export type StudentFilter = "all" | "pending" | "given" | "not_given";
export function filterStudents<T extends Pick<StudentRow, "status" | "niat_id" | "name" | "batch">>(rows: T[], f: StudentFilter, q: string): T[] {
  const needle = q.trim().toLowerCase();
  return rows.filter((s) => {
    if (f === "pending" && s.status) return false;
    if (f === "given" && s.status !== "given") return false;
    if (f === "not_given" && s.status !== "not_given") return false;
    if (!needle) return true;
    return [s.niat_id, s.name, s.batch ?? ""].some((x) => x.toLowerCase().includes(needle));
  });
}

/** Per product line: list product, allocated (sent), received (null until confirmed), given, left with the
 *  university (received − given). */
export function distribution(
  items: { id: string; name: string; qty: number; student_product: string | null }[],
  received: Map<string, number> | null,
  counts: ItemCounts[],
) {
  return items.map((i) => {
    const got = received ? received.get(i.id) ?? 0 : null;
    const given = counts.find((c) => c.item_id === i.id)?.given ?? 0;
    return { id: i.id, name: i.name, listProduct: i.student_product, allocated: i.qty, received: got, given, left: got === null ? null : got - given };
  });
}
