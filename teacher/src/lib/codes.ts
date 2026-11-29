// Join links and review-code text shared by the control panel, presenter view and review-code list.

/** Where the student app lives; the QR code and join links point there. */
export const STUDENT_URL: string = (import.meta.env.VITE_STUDENT_URL ?? 'http://localhost:5173').replace(/\/+$/, '');

/** "K7M2QX" -> "K7M-2QX" */
export function formatCode(code: string): string {
	return code.length === 6 ? `${code.slice(0, 3)}-${code.slice(3)}` : code;
}

/** Codes are stored and linked without the dash. */
export function rawCode(code: string): string {
	return code.replace(/[\s-]/g, '').toUpperCase();
}

export function joinLink(code: string): string {
	return `${STUDENT_URL}/?code=${rawCode(code)}`;
}

/** Host (and path) of the student app, for display next to the code. */
export function studentHost(): string {
	return STUDENT_URL.replace(/^https?:\/\//, '');
}

/** The one line a teacher pastes into Moodle. */
export function moodleLine(title: string, code: string): string {
	return `Review code for “${title}”: ${formatCode(rawCode(code))} – ${joinLink(code)}`;
}

/** The one line a teacher pastes into the Moodle course: students sign in once with their school email. */
export function courseMoodleLine(courseName: string, code: string): string {
	return `SlideBuddy for “${courseName}”: ${joinLink(code)} – course code ${formatCode(rawCode(code))}`;
}

export async function copyText(text: string): Promise<boolean> {
	try {
		await navigator.clipboard.writeText(text);
		return true;
	} catch {
		return false;
	}
}

export function initialsOf(name: string): string {
	return name
		.split(/\s+/)
		.filter(Boolean)
		.map((w) => w[0])
		.slice(0, 2)
		.join('')
		.toUpperCase();
}
