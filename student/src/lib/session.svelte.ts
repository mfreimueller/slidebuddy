// What the browser remembers: the participant token, so a reload, a locked screen or a
// reboot resumes the same participant instead of creating a new one.
const TOKEN_KEY = 'slidebuddy.student.token';

function read<T>(storage: Storage | undefined, key: string): T | null {
	try {
		const raw = storage?.getItem(key);
		return raw ? (JSON.parse(raw) as T) : null;
	} catch {
		return null;
	}
}

function write(storage: Storage | undefined, key: string, value: unknown) {
	try {
		if (value === null) storage?.removeItem(key);
		else storage?.setItem(key, JSON.stringify(value));
	} catch {
		// Storage blocked (private mode): the app still works until the page is reloaded.
	}
}

class Session {
	token = $state<string | null>(null);

	constructor() {
		if (typeof localStorage === 'undefined') return;
		this.token = read<string>(localStorage, TOKEN_KEY);
	}

	setToken(token: string) {
		this.token = token;
		write(localStorage, TOKEN_KEY, token);
	}

	/** Forget everything, for "not you?" and for expired tokens. */
	clear() {
		this.token = null;
		write(localStorage, TOKEN_KEY, null);
	}
}

export const session = new Session();
