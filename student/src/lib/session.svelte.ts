// What the browser remembers: the participant token plus the session it belongs to, so a
// reload, a locked screen or a reboot resumes the same participant instead of creating a new one.
const KEY = 'slidebuddy.student.session';

export interface Joined {
	token: string;
	code: string;
	label: string;
}

function read(): Joined | null {
	try {
		const raw = localStorage.getItem(KEY);
		return raw ? (JSON.parse(raw) as Joined) : null;
	} catch {
		return null;
	}
}

function write(value: Joined | null) {
	try {
		if (value === null) localStorage.removeItem(KEY);
		else localStorage.setItem(KEY, JSON.stringify(value));
	} catch {
		// Storage blocked (private mode): the app still works until the page is reloaded.
	}
}

class Session {
	token = $state<string | null>(null);
	code = $state<string | null>(null);
	label = $state<string | null>(null);

	constructor() {
		if (typeof localStorage === 'undefined') return;
		const joined = read();
		if (joined) {
			this.token = joined.token;
			this.code = joined.code;
			this.label = joined.label;
		}
	}

	set(joined: Joined) {
		this.token = joined.token;
		this.code = joined.code;
		this.label = joined.label;
		write(joined);
	}

	/** Forget everything, for "not you?" and for expired tokens. */
	clear() {
		this.token = null;
		this.code = null;
		this.label = null;
		write(null);
	}
}

export const session = new Session();
