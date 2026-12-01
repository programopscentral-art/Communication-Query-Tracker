// Pure permission checks (no database, no Next.js) so they can be tested on their own.

export const FULL_ADMIN_ONLY_REPORT_NOW = "Only full admins can send a report reminder. Ask a full admin if one is needed.";

/** Event "Send report reminder now": full admins only — both the signed-in role and
 *  the database's is_admin() must agree. Returns the refusal message, or null if allowed. */
export function reportNowRefusal(user: { role: string } | null, dbIsAdmin: boolean | null): string | null {
  if (!user || user.role !== "admin") return FULL_ADMIN_ONLY_REPORT_NOW;
  if (dbIsAdmin !== true) return FULL_ADMIN_ONLY_REPORT_NOW;
  return null;
}
