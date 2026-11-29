// What the browser remembers. Per presentation code: the participant token and name, so a
// reload, a locked screen or a reboot resumes the same participant instead of creating a new one.
// "Remember my name" is a separate setting (NAME_KEY) and survives across presentations.
const SESSION_PREFIX = 'slidebuddy.student.live.';
const NAME_KEY = 'slidebuddy.student.name';

export interface Joined {
	code: string;
	token: string;
	name: string;
}

export function loadJoined(code: string): Joined | null {
	try {
		const raw = localStorage.getItem(SESSION_PREFIX + code);
		if (!raw) return null;
		const v = JSON.parse(raw) as Partial<Joined>;
		return v.token && v.name ? { code, token: v.token, name: v.name } : null;
	} catch {
		return null;
	}
}

export function saveJoined(joined: Joined): void {
	try {
		localStorage.setItem(SESSION_PREFIX + joined.code, JSON.stringify(joined));
	} catch {
		// Storage blocked (private mode): the app works until the page is reloaded.
	}
}

export function clearJoined(code: string): void {
	try {
		localStorage.removeItem(SESSION_PREFIX + code);
	} catch {
		// nothing to clean up
	}
}

export function rememberedName(): string {
	try {
		return localStorage.getItem(NAME_KEY) ?? '';
	} catch {
		return '';
	}
}

export function setRememberedName(name: string | null): void {
	try {
		if (name) localStorage.setItem(NAME_KEY, name);
		else localStorage.removeItem(NAME_KEY);
	} catch {
		// Storage blocked: the name just isn't remembered.
	}
}
