/** Parser for the "paste list" box of the Students tab: one student per line. */

export type StudentLineError = 'noEmail' | 'multipleEmails' | 'noName' | 'invalidEmail' | 'nameTooLong' | 'duplicate';

export interface StudentLine {
	/** 1-based line number in the pasted text. */
	line: number;
	/** Normalized (trim + lowercase); empty when the line has none. */
	email: string;
	name: string;
	status: 'new' | 'existing' | 'error';
	error?: StudentLineError;
}

const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
export const MAX_NAME = 200;
const MAX_EMAIL = 254;

/**
 * Splits on tab, `;` or `,`; the field with an `@` is the email, the other non-empty fields (in order, joined by a
 * space) are the name. Blank lines are ignored. `existing` are the emails already in the course (any case).
 */
export function parseStudentList(text: string, existing: Iterable<string> = []): StudentLine[] {
	const known = new Set([...existing].map((e) => e.trim().toLowerCase()));
	const seen = new Set<string>();
	const out: StudentLine[] = [];
	text.split(/\r?\n/).forEach((raw, i) => {
		if (raw.trim() === '') return;
		const fields = raw
			.split(/[\t;,]/)
			.map((f) => f.trim())
			.filter((f) => f !== '');
		const emails = fields.filter((f) => f.includes('@'));
		const name = fields.filter((f) => !f.includes('@')).join(' ');
		const email = (emails[0] ?? '').toLowerCase();
		const line = { line: i + 1, email, name };
		const fail = (error: StudentLineError): StudentLine => ({ ...line, status: 'error', error });
		if (emails.length === 0) return void out.push(fail('noEmail'));
		if (emails.length > 1) return void out.push(fail('multipleEmails'));
		if (name === '') return void out.push(fail('noName'));
		if (!EMAIL.test(email) || email.length > MAX_EMAIL) return void out.push(fail('invalidEmail'));
		if (name.length > MAX_NAME) return void out.push(fail('nameTooLong'));
		if (seen.has(email)) return void out.push(fail('duplicate'));
		seen.add(email);
		out.push({ ...line, status: known.has(email) ? 'existing' : 'new' });
	});
	return out;
}
