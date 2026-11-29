import type { SQLInstance } from '../../db/sql.js';

// School years the teacher deleted (school_years.deleted_at). Their JSON files stay on disk but the
// roster ignores them. Kept in memory because the roster is read synchronously on every request.

let deleted = new Set<string>();

export const isYearDeleted = (yearId: string): boolean => deleted.has(yearId);

export function markYearDeleted(yearId: string): void {
  deleted.add(yearId);
}

/** Replaces the set (startup, tests). */
export function setDeletedYears(ids: Iterable<string>): void {
  deleted = new Set(ids);
}

export async function loadDeletedYears(db: SQLInstance): Promise<void> {
  const rows = await db<{ id: string }[]>`SELECT id FROM school_years WHERE deleted_at IS NOT NULL`;
  setDeletedYears(rows.map((r) => r.id));
}
