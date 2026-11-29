// Pure helpers for the slide fullscreen / focus view. No Svelte, no module-level DOM access.

export type FullscreenMode = 'native' | 'focus';

/** Structural subset of `Document` so the helpers can be tested without a DOM. */
export interface FsDocument {
	fullscreenEnabled?: boolean;
	fullscreenElement?: Element | null;
	webkitFullscreenElement?: Element | null;
	exitFullscreen?: () => Promise<void>;
	webkitExitFullscreen?: () => void;
}
export interface FsElement {
	requestFullscreen?: (options?: FullscreenOptions) => Promise<void>;
	webkitRequestFullscreen?: () => void;
}

/**
 * Element fullscreen where the browser offers it, otherwise the CSS "focus view" (iPhone Safari
 * has `fullscreenEnabled` false and no `webkitRequestFullscreen` on arbitrary elements).
 */
export function fullscreenSupport(doc: FsDocument, el: FsElement): FullscreenMode {
	if (doc.fullscreenEnabled && typeof el.requestFullscreen === 'function') return 'native';
	if (typeof el.webkitRequestFullscreen === 'function') return 'native';
	return 'focus';
}

export function currentFullscreenElement(doc: FsDocument): Element | null {
	return doc.fullscreenElement ?? doc.webkitFullscreenElement ?? null;
}

export async function requestFullscreen(el: FsElement): Promise<void> {
	if (typeof el.requestFullscreen === 'function') await el.requestFullscreen();
	else if (typeof el.webkitRequestFullscreen === 'function') el.webkitRequestFullscreen();
	else throw new Error('Fullscreen is not supported');
}

export async function exitFullscreen(doc: FsDocument): Promise<void> {
	if (!currentFullscreenElement(doc)) return;
	if (typeof doc.exitFullscreen === 'function') await doc.exitFullscreen();
	else if (typeof doc.webkitExitFullscreen === 'function') doc.webkitExitFullscreen();
}

export const SWIPE_THRESHOLD = 50;

/**
 * Horizontal swipe -> navigation. Swiping left goes to the next slide. Returns null when the
 * gesture is too short or mostly vertical (so scrolling is never taken for a slide change).
 */
export function swipeDirection(dx: number, dy: number, threshold = SWIPE_THRESHOLD): 'next' | 'prev' | null {
	if (Math.abs(dx) < threshold) return null;
	if (Math.abs(dx) < Math.abs(dy) * 1.5) return null;
	return dx < 0 ? 'next' : 'prev';
}

/** The largest box of the given aspect ratio (default 16:9) that fits inside width x height. */
export function fitBox(width: number, height: number, ratio = 16 / 9): { width: number; height: number } {
	if (!(width > 0) || !(height > 0)) return { width: 0, height: 0 };
	if (width / height > ratio) return { width: Math.floor(height * ratio), height: Math.floor(height) };
	return { width: Math.floor(width), height: Math.floor(width / ratio) };
}
