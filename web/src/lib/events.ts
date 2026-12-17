// Shared Event Reports definitions (used by the sync, admin pages, and staff pages).

export type FieldKind = "text" | "textarea" | "link" | "number-ish" | "choice";
export type FieldDef = { key: string; label: string; kind: FieldKind; hint?: string };

/** Event details — Student Engagement team (full admins) only. */
export const DETAIL_FIELDS: FieldDef[] = [
  { key: "conducted_by", label: "Conducted by", kind: "choice", hint: "NIAT / University" },
  { key: "cma_assigned", label: "CMA assigned", kind: "choice" },
  { key: "category", label: "Event category", kind: "choice" },
  { key: "subcategory", label: "Event subcategory", kind: "choice" },
  { key: "coverage", label: "Event coverage by", kind: "choice", hint: "Students / Branding team / Freelancer" },
  { key: "duration", label: "Event duration", kind: "text", hint: "e.g. 1 day, 2 hrs" },
  { key: "mode", label: "Event mode", kind: "choice", hint: "Offline / Online" },
];

/** Admin-only tracking fields shown alongside the details. */
export const TRACKING_FIELDS: FieldDef[] = [
  { key: "zoho_status", label: "Loaded to Zoho (CRM team)", kind: "choice", hint: "Yes / No / NA" },
  { key: "admin_comments", label: "Reviewer comments", kind: "textarea" },
];

/** The event report — filled by the university's staff. */
export const REPORT_FIELDS: FieldDef[] = [
  { key: "description", label: "Event description (3–4 lines)", kind: "textarea" },
  { key: "registrations", label: "No. of registrations", kind: "number-ish", hint: "A number, or NA" },
  { key: "participants", label: "No. of participants", kind: "number-ish", hint: "A number, or NA" },
  { key: "feedback_rate", label: "Feedback response rate", kind: "text", hint: "e.g. 150/200" },
  { key: "avg_rating", label: "Average feedback rating", kind: "text", hint: "e.g. 4.5/5" },
  { key: "feedback", label: "Event feedback", kind: "textarea" },
  { key: "highlights", label: "What went well / highlights", kind: "textarea" },
  { key: "improvements", label: "Suggested improvements", kind: "textarea" },
  { key: "photos_link", label: "Event photos link", kind: "link" },
  { key: "registration_form_link", label: "Registration response report", kind: "link" },
  { key: "feedback_form_link", label: "Feedback response report", kind: "link" },
  { key: "recording_link", label: "Event recording (if online)", kind: "link" },
];

/** The event description is written by the admin (New event / event page) and is read-only for staff.
 *  It stays in REPORT_FIELDS so the sheet sync keeps carrying it, but staff forms use STAFF_REPORT_FIELDS. */
export const DESCRIPTION_FIELD: FieldDef = REPORT_FIELDS.find((f) => f.key === "description")!;
export const STAFF_REPORT_FIELDS: FieldDef[] = REPORT_FIELDS.filter((f) => f.key !== "description");

/** OLDER events (no Submit step): the 6 fields that make a report "complete" (mirrors events.report_filled — 0033). */
export const REQUIRED_REPORT_KEYS = [
  "registrations", "participants", "feedback", "highlights", "improvements", "photos_link",
] as const;
export const REPORT_TOTAL = REQUIRED_REPORT_KEYS.length; // 6

/** NEW events (PB-09, 0068 — events.report_submit_required, set by the database: dated 9 Dec 2026 or later, or added
 *  from then on): all 11 staff report fields are mandatory for university staff ("NA" / "N/A" counts as filled),
 *  then Submit. Done = submitted (events.report_done). Mirrors events.report_fields_filled (0–11). */
export const SUBMIT_REPORT_TOTAL = STAFF_REPORT_FIELDS.length; // 11

export const isFilled = (v: unknown) => typeof v === "string" ? v.trim() !== "" : v != null && String(v).trim() !== "";

/** The report fields still empty, in form order (same labels as the form and the database's list). */
export function missingReportFields(row: Record<string, unknown>): FieldDef[] {
  return STAFF_REPORT_FIELDS.filter((f) => !isFilled(row[f.key]));
}

/** The report columns to select when a reminder needs the missing fields' names. */
export const REPORT_FIELD_COLS = STAFF_REPORT_FIELDS.map((f) => f.key).join(", ");

/** The report columns every badge / meter / reminder needs to tell the two kinds of event apart. */
export type ReportRow = {
  report_submit_required?: boolean | null;
  report_status?: string | null;
  report_filled?: number | null;
  report_fields_filled?: number | null;
};
export const usesSubmit = (r: ReportRow) => r.report_submit_required === true;

/** Older events: pending / partial / complete by the 6 key fields (as before). New events (0068 / 0072): Not submitted →
 *  Awaiting approval (submitted) → Approved, or Sent back (staff fix + resubmit). */
export type ReportStatus = "pending" | "partial" | "complete" | "not_submitted" | "submitted" | "sent_back" | "approved";
const SUBMIT_STATES = ["not_submitted", "submitted", "sent_back", "approved"] as const;
export function reportStatus(r: ReportRow): ReportStatus {
  if (usesSubmit(r)) {
    const st = r.report_status as ReportStatus;
    return (SUBMIT_STATES as readonly string[]).includes(st) ? st : "not_submitted";
  }
  const n = r.report_filled ?? 0;
  return n <= 0 ? "pending" : n >= REPORT_TOTAL ? "complete" : "partial";
}
/** "x of N": older events count the 6 key fields, new events all 11. */
export function reportProgress(r: ReportRow): { filled: number; total: number } {
  return usesSubmit(r)
    ? { filled: r.report_fields_filled ?? 0, total: SUBMIT_REPORT_TOTAL }
    : { filled: r.report_filled ?? 0, total: REPORT_TOTAL };
}
export const REPORT_STATUS_LABEL: Record<ReportStatus, string> = {
  pending: "Report pending",
  partial: "Report in progress",
  complete: "Report complete",
  not_submitted: "Not submitted",
  submitted: "Awaiting approval",
  sent_back: "Sent back",
  approved: "Approved",
};
export const REPORT_STATUS_STYLE: Record<ReportStatus, string> = {
  pending: "bg-amber-100 text-amber-800",
  partial: "bg-blue-100 text-blue-800",
  complete: "bg-green-100 text-green-800",
  not_submitted: "bg-amber-100 text-amber-800",
  submitted: "bg-blue-100 text-blue-800",
  sent_back: "bg-red-100 text-red-800",
  approved: "bg-green-100 text-green-800",
};
/** Approve / Send back remarks limit (0072; the database checks it too). */
export const REVIEW_REMARKS_MAX = 1000;
/** Columns to select for ReportBadge / ReportMeter. */
export const REPORT_STATE_COLS = "report_submit_required, report_status, report_filled, report_fields_filled, report_done";

/** "2025-10-01" → "Oct 2025". */
export function periodLabel(period: string | null | undefined): string {
  if (!period) return "—";
  const [y, m] = period.split("-").map(Number);
  return new Date(Date.UTC(y, (m || 1) - 1, 1)).toLocaleString("en-IN", { month: "short", year: "numeric", timeZone: "UTC" });
}

/** "2025-10-06" → "06 Oct 2025" (dates are stored as plain calendar dates). */
export function fmtEventDate(d: string | null | undefined): string {
  if (!d) return "";
  const [y, m, day] = d.split("-").map(Number);
  return new Date(Date.UTC(y, m - 1, day)).toLocaleString("en-IN", { day: "2-digit", month: "short", year: "numeric", timeZone: "UTC" });
}

export function isUrl(v: string | null | undefined): boolean {
  return !!v && /^https?:\/\/\S+$/i.test(v.trim());
}
