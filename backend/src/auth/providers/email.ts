import { getDb } from '../../db/connection.js';
import { config } from '../../config.js';
import { claimLoginToken, issueLoginToken } from '../../lib/teacher_auth.js';
import { sendMail } from '../../lib/mailer.js';
import type { Teacher } from '../../lib/teachers.js';
import type { EmailLinkProvider } from '../types.js';

function escapeHtml(s: string): string {
  return s.replace(/[&<>"']/g, (ch) => `&#${ch.charCodeAt(0)};`);
}

export const emailProvider: EmailLinkProvider = {
  id: 'email',
  kind: 'email-link',
  label: 'E-Mail-Link',

  // Creates a link for a known teacher and mails it. Does nothing for unknown emails.
  // The caller answers 202 in both cases; mail is sent in the background so response
  // time does not reveal whether the address exists.
  async request(email) {
    const db = getDb();
    const rows = await db<Teacher[]>`
      SELECT id, email, display_name AS displayName FROM teachers WHERE email = ${email}
    `;
    const teacher = rows[0];
    if (!teacher) return;

    const token = await issueLoginToken(db, teacher.id);
    const link = `${config().publicTeacherUrl}/auth/verify?token=${token}`;
    void sendMail({
      to: teacher.email,
      subject: 'Anmeldung bei SlideBuddy',
      text:
        `Hallo ${teacher.displayName},\n\nmit diesem Link meldest du dich bei SlideBuddy an:\n${link}\n\n` +
        `Der Link funktioniert einmal und läuft in 15 Minuten ab. Wenn du ihn nicht angefordert hast, kannst du diese E-Mail ignorieren.`,
      html:
        `<p>Hallo ${escapeHtml(teacher.displayName)},</p><p><a href="${link}">Bei SlideBuddy anmelden</a></p>` +
        `<p>Der Link funktioniert einmal und läuft in 15 Minuten ab. Wenn du ihn nicht angefordert hast, kannst du diese E-Mail ignorieren.</p>`,
    }).catch((err) => console.error('sign-in mail failed', err));
  },

  // Throws LINK_EXPIRED / LINK_INVALID. The subject is the teacher's email, as in the backfilled identities.
  async verify(token) {
    const teacher = await claimLoginToken(getDb(), token);
    return { provider: 'email', subject: teacher.email, email: teacher.email, emailVerified: true, displayName: teacher.displayName };
  },
};
