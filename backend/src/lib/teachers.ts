import type { SQLInstance } from '../db/sql.js';

export function normaliseEmail(email: string): string {
  return email.trim().toLowerCase();
}

export interface Teacher {
  id: number;
  email: string;
  displayName: string;
}

export async function addTeacher(
  db: SQLInstance,
  email: string,
  displayName: string
): Promise<{ created: boolean; teacher: Teacher }> {
  const key = normaliseEmail(email);
  const existing = await db<Teacher[]>`
    SELECT id, email, display_name AS displayName FROM teachers WHERE email = ${key}
  `;
  if (existing[0]) return { created: false, teacher: existing[0] };
  const res = await db`
    INSERT INTO teachers (email, display_name, created_at) VALUES (${key}, ${displayName.trim()}, ${new Date()})
  `;
  // Every teacher can sign in by email link; the identity is what resolveTeacher looks up first.
  await db`
    INSERT IGNORE INTO teacher_identities (provider, subject, teacher_id, created_at)
    VALUES ('email', ${key}, ${res.lastInsertRowid}, ${new Date()})
  `;
  return { created: true, teacher: { id: res.lastInsertRowid, email: key, displayName: displayName.trim() } };
}
