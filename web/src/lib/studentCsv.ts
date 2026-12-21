// Assets student lists (0076) — pure helpers: CSV reading (in the browser; the raw file is never uploaded), the
// template, the replace preview and the per-item distribution table. No database, no network.

export const MAX_STUDENTS = 5000;
export type StudentIn = { student_id: string; name: string; batch: string };
export type ParsedList = { students: StudentIn[]; skipped: number; duplicates: number };
export type StudentStatus = "given" | "not_given" | null;
export type StudentRow = {
  id: string; student_id: string; name: string; batch: string | null; status: StudentStatus;
  remarks: string | null; marked_by: string | null; marked_at: string | null;
};
export type StudentCounts = { total: number; given: number; not_given: number };

export const CSV_ERRORS = {
  columns: "The CSV needs a Name column and a Student ID column (Batch is optional).",
  empty: "No valid student rows found.",
  tooMany: "That's more than 5,000 students.",
  long: "A Student ID, name or batch in the CSV is too long (ID 100, name 200, batch 100 characters).",
} as const;

export const TEMPLATE_NAME = "student-list-template.csv";
export const TEMPLATE_CSV = "Name,Student ID,Batch\r\nAarav Sharma,NIAT2025001,2025\r\n";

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
const ID_HEADERS = ["studentid", "id", "idno", "rollnumber", "rollno", "regno", "registrationnumber", "registrationno", "enrolment", "enrollment", "enrolmentno", "enrollmentno", "enrolmentnumber", "enrollmentnumber"];
const BATCH_HEADERS = ["batch", "section", "class", "year"];
function findColumn(headers: string[], names: string[]): number {
  for (const n of names) {
    const i = headers.indexOf(n);
    if (i >= 0) return i;
  }
  return -1;
}

/** Reads a student CSV. Rows missing a Name or Student ID are skipped (blank lines aren't counted); duplicate IDs
 *  (any case) keep the first. Returns the list or the error to show. */
export function parseStudentCsv(text: string): ParsedList | { error: string } {
  const rows = parseCsv(text);
  const headerAt = rows.findIndex((r) => r.some((c) => c.trim()));
  if (headerAt < 0) return { error: CSV_ERRORS.columns };
  const headers = rows[headerAt].map(norm);
  const iName = findColumn(headers, NAME_HEADERS);
  const iId = findColumn(headers, ID_HEADERS);
  const iBatch = findColumn(headers, BATCH_HEADERS);
  if (iName < 0 || iId < 0) return { error: CSV_ERRORS.columns };
  const seen = new Set<string>();
  const students: StudentIn[] = [];
  let skipped = 0;
  let duplicates = 0;
  for (const r of rows.slice(headerAt + 1)) {
    if (!r.some((c) => c.trim())) continue;
    const name = (r[iName] ?? "").trim().replace(/\s+/g, " ");
    const id = (r[iId] ?? "").trim();
    const batch = iBatch >= 0 ? (r[iBatch] ?? "").trim() : "";
    if (!name || !id) { skipped++; continue; }
    const key = id.toUpperCase();
    if (seen.has(key)) { duplicates++; continue; }
    seen.add(key);
    if (id.length > 100 || name.length > 200 || batch.length > 100) return { error: CSV_ERRORS.long };
    students.push({ student_id: id, name, batch });
  }
  if (!students.length) return { error: CSV_ERRORS.empty };
  if (students.length > MAX_STUDENTS) return { error: CSV_ERRORS.tooMany };
  return { students, skipped, duplicates };
}

const plural = (n: number, one: string, many = `${one}s`) => `${n.toLocaleString("en-IN")} ${n === 1 ? one : many}`;

/** "60 students from kkh.csv · 1 row skipped (no student ID or name) · 1 duplicate removed" */
export function parsedSummary(p: ParsedList, file: string | null): string {
  return [
    `${plural(p.students.length, "student")}${file ? ` from ${file}` : ""}`,
    p.skipped ? `${plural(p.skipped, "row")} skipped (no student ID or name)` : "",
    p.duplicates ? `${plural(p.duplicates, "duplicate")} removed` : "",
  ].filter(Boolean).join(" · ");
}

/** Replace preview: how many of the current students stay (and keep their status) and how many go. */
export function replacePreview(current: Pick<StudentRow, "student_id" | "status">[], next: StudentIn[]) {
  const ids = new Set(next.map((s) => s.student_id.toUpperCase()));
  const kept = current.filter((s) => ids.has(s.student_id.toUpperCase()));
  return { kept: kept.length, keepStatus: kept.filter((s) => s.status).length, removed: current.length - kept.length };
}

/** "Found 58 students · 1 skipped · 2 duplicates removed · 30 keep their status · 3 not in the new file will be removed" */
export function previewLine(p: ParsedList, current: Pick<StudentRow, "student_id" | "status">[]): string {
  const r = replacePreview(current, p.students);
  return [
    `Found ${plural(p.students.length, "student")}`,
    p.skipped ? `${p.skipped.toLocaleString("en-IN")} skipped` : "",
    p.duplicates ? `${plural(p.duplicates, "duplicate")} removed` : "",
    current.length ? `${r.keepStatus.toLocaleString("en-IN")} keep their status` : "",
    current.length ? `${r.removed.toLocaleString("en-IN")} not in the new file will be removed` : "",
  ].filter(Boolean).join(" · ");
}

export function countsOf(rows: Pick<StudentRow, "status">[]): StudentCounts {
  return {
    total: rows.length,
    given: rows.filter((s) => s.status === "given").length,
    not_given: rows.filter((s) => s.status === "not_given").length,
  };
}

/** "Students (34 of 60 given · 3 not given)" summary text, without the word Students. */
export function studentsSummary(c: StudentCounts | null): string {
  if (!c || !c.total) return "no list yet";
  return `${c.given.toLocaleString("en-IN")} of ${c.total.toLocaleString("en-IN")} given${c.not_given ? ` · ${c.not_given.toLocaleString("en-IN")} not given` : ""}`;
}

export type StudentFilter = "all" | "pending" | "given" | "not_given";
export function filterStudents<T extends Pick<StudentRow, "status" | "student_id" | "name" | "batch">>(rows: T[], f: StudentFilter, q: string): T[] {
  const needle = q.trim().toLowerCase();
  return rows.filter((s) => {
    if (f === "pending" && s.status) return false;
    if (f === "given" && s.status !== "given") return false;
    if (f === "not_given" && s.status !== "not_given") return false;
    if (!needle) return true;
    return [s.student_id, s.name, s.batch ?? ""].some((x) => x.toLowerCase().includes(needle));
  });
}

/** Per item: allocated (sent), received (null until confirmed), given to students, left with the university. */
export function distribution(
  items: { id: string; name: string; qty: number }[],
  received: Map<string, number> | null,
  given: number,
) {
  return items.map((i) => {
    const got = received ? received.get(i.id) ?? 0 : null;
    return { id: i.id, name: i.name, allocated: i.qty, received: got, given, left: got === null ? null : got - given };
  });
}
