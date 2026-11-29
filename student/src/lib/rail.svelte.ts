// Whether the slide list rail (left of the stage) is collapsed. Remembered per browser and shared
// by the live and review pages. Storage may be unavailable (private mode), so every access is guarded.
export const RAIL_KEY = 'slidebuddy.railCollapsed';

export function loadRailCollapsed(storage: Pick<Storage, 'getItem'> | undefined = safeStorage()): boolean {
	try {
		return storage?.getItem(RAIL_KEY) === '1';
	} catch {
		return false;
	}
}

export function saveRailCollapsed(collapsed: boolean, storage: Pick<Storage, 'setItem' | 'removeItem'> | undefined = safeStorage()): void {
	try {
		if (collapsed) storage?.setItem(RAIL_KEY, '1');
		else storage?.removeItem(RAIL_KEY);
	} catch {
		/* not remembered */
	}
}

function safeStorage(): Storage | undefined {
	try {
		return typeof localStorage === 'undefined' ? undefined : localStorage;
	} catch {
		return undefined;
	}
}

class RailState {
	collapsed = $state(false);
	/** Read the remembered value; call once on the client (onMount). */
	restore() {
		this.collapsed = loadRailCollapsed();
	}
	toggle() {
		this.collapsed = !this.collapsed;
		saveRailCollapsed(this.collapsed);
	}
}

export const rail = new RailState();
