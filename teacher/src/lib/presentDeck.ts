import { goto } from '$app/navigation';
import { api } from './api.js';
import type { CreatePresentationResponse } from './types.js';

/** Starts a presentation of the deck and opens its control page (throws an ApiError on failure). */
export async function presentDeck(slug: string): Promise<void> {
	const res = await api<CreatePresentationResponse>('/teacher/presentations', { method: 'POST', body: { deck: slug } });
	await goto(`/presentations/${res.id}`);
}

/** URL of a deck asset (`images/x.png`) as the browser can load it (public, cacheable route). */
export function deckAssetUrl(slug: string, path: string): string {
	const base = import.meta.env.VITE_API_URL ?? '/api';
	return `${base}/decks/${encodeURIComponent(slug)}/assets/${path.split('/').map(encodeURIComponent).join('/')}`;
}
