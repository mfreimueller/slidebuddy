import type { SQLInstance } from '../db/sql.js';
import { AppError } from '../errors.js';
import { addTeacher, normaliseEmail, type Teacher } from '../lib/teachers.js';
import type { ProvisioningPolicy, VerifiedIdentity } from './types.js';

const notRegistered = () =>
  new AppError(403, 'NOT_REGISTERED', 'This account is not registered as a teacher. Ask your administrator.');

// Maps a verified identity to a teacher, or refuses. This is the only place that decides who gets in.
export async function resolveTeacher(db: SQLInstance, identity: VerifiedIdentity, policy: ProvisioningPolicy): Promise<Teacher> {
  const known = await db<Teacher[]>`
    SELECT t.id, t.email, t.display_name AS displayName
    FROM teacher_identities i JOIN teachers t ON t.id = i.teacher_id
    WHERE i.provider = ${identity.provider} AND i.subject = ${identity.subject}
  `;
  if (known[0]) return known[0];

  // Both paths below trust the email, so an address the provider did not verify never counts.
  const email = identity.emailVerified && identity.email ? normaliseEmail(identity.email) : null;
  if (!email) throw notRegistered();

  const byEmail = await db<Teacher[]>`
    SELECT id, email, display_name AS displayName FROM teachers WHERE email = ${email}
  `;
  if (byEmail[0]) {
    await link(db, byEmail[0].id, identity);
    return byEmail[0];
  }

  if (policy.provisioning !== 'auto-create') throw notRegistered();
  const domain = email.slice(email.lastIndexOf('@') + 1);
  if (!policy.allowedEmailDomains.map((d) => d.toLowerCase()).includes(domain)) throw notRegistered();

  const { teacher } = await addTeacher(db, email, identity.displayName?.trim() || email.split('@')[0]!);
  await link(db, teacher.id, identity);
  return teacher;
}

// INSERT IGNORE: a concurrent first login may have linked it already.
async function link(db: SQLInstance, teacherId: number, identity: VerifiedIdentity): Promise<void> {
  await db`
    INSERT IGNORE INTO teacher_identities (provider, subject, teacher_id, created_at)
    VALUES (${identity.provider}, ${identity.subject}, ${teacherId}, ${new Date()})
  `;
}
