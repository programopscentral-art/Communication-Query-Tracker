// Who may open a university board — a pure rule (no I/O) so it can be unit-tested.
// Used by requireUniversityAccess (lib/auth.ts). The database enforces the same thing for the
// data itself: my_university_ids() only returns universities of an ACTIVE staff record (0058).

export type BoardUser = {
  role: "admin" | "boa";
  boa_id: string | null;
  /** The linked staff record is active. False when there is no staff record. */
  staff_active: boolean;
  can_view_admin: boolean;
};

export type BoardDecision =
  | { kind: "edit" }          // full admin, or active staff assigned to this university
  | { kind: "view" }          // read-only admin (any board, view only)
  | { kind: "own" }           // active staff, not assigned here → send to their own board
  | { kind: "home" };         // no active staff record → home page (explains, never loops)

/** `assignedHere` = the user's staff record is linked to this university. */
export function boardDecision(u: BoardUser, assignedHere: boolean): BoardDecision {
  if (u.role === "admin") return { kind: "edit" };
  const activeStaff = !!u.boa_id && u.staff_active;
  if (activeStaff && assignedHere) return { kind: "edit" };
  if (u.can_view_admin) return { kind: "view" };
  return activeStaff ? { kind: "own" } : { kind: "home" };
}
