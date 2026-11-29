import { download } from './api.js';

/** Safety-net downloads of decks (backend: GET /teacher/decks/…/download.*). */
export function downloadDeck(slug: string, kind: 'md' | 'zip'): Promise<void> {
	return download(`/teacher/decks/${encodeURIComponent(slug)}/download.${kind}`, `${slug}.${kind}`);
}

export function downloadAllDecks(): Promise<void> {
	return download('/teacher/decks/download-all.zip', 'slidebuddy-decks.zip');
}
