// Pure helpers for deck access (docs/spec-ownership-public-auth.md §3.2, §3.5): which decks the list shows under a
// filter chip, which actions an access level allows, and how the editor derives its own access from the member list.
import type { DeckMember, DeckSummary } from './types.js';

export type DeckAccess = DeckSummary['access'];
export type DeckFilter = 'all' | DeckAccess | 'public';

export const DECK_FILTERS: readonly DeckFilter[] = ['all', 'owner', 'edit', 'use', 'public'];

type Filterable = Pick<DeckSummary, 'access' | 'public'>;

/**
 * Decks matching the chip: `owner` = mine, `edit` = shared with me (as editor), `use` = only through a course,
 * `public` = reachable by link (mine and other teachers'). Every signed-in teacher may use a public deck, so another
 * teacher's public deck has access `use` too; it is listed under `public` only, so "Via courses" keeps meaning
 * "decks I got through a course". My own public decks stay under `owner` and also show under `public`.
 */
export function filterByAccess<T extends Filterable>(decks: T[], filter: DeckFilter): T[] {
	if (filter === 'all') return decks;
	if (filter === 'public') return decks.filter((d) => d.public);
	if (filter === 'use') return decks.filter((d) => d.access === 'use' && !d.public);
	return decks.filter((d) => d.access === filter);
}

/** How many decks each chip would show. */
export function accessCounts(decks: Filterable[]): Record<DeckFilter, number> {
	const counts: Record<DeckFilter, number> = { all: decks.length, owner: 0, edit: 0, use: 0, public: 0 };
	for (const d of decks) {
		if (d.public) counts.public++;
		if (d.access === 'use' && d.public) continue;
		counts[d.access]++;
	}
	return counts;
}

export interface DeckActions {
	/** Save, restore versions, upload images, change title and folder. */
	edit: boolean;
	rename: boolean;
	changeFolder: boolean;
	restore: boolean;
	/** Delete, manage members, transfer. */
	delete: boolean;
	manageMembers: boolean;
	/** An editor may leave the deck. */
	leave: boolean;
	/** The deck's members are visible in the UI (read-only for editors). */
	viewMembers: boolean;
	/** Make the deck public, switch it off, get a new link. */
	managePublic: boolean;
	/** The share dialog has something to show: the members and/or, for a public deck, its link. */
	openShare: boolean;
	/** Always available with `use`. */
	duplicate: boolean;
	present: boolean;
	print: boolean;
	download: boolean;
}

export function deckActions(access: DeckAccess, isPublic = false): DeckActions {
	const owner = access === 'owner';
	const edit = owner || access === 'edit';
	return {
		edit,
		rename: edit,
		changeFolder: edit,
		restore: edit,
		delete: owner,
		manageMembers: owner,
		leave: access === 'edit',
		viewMembers: edit,
		managePublic: owner,
		openShare: edit || isPublic,
		duplicate: true,
		present: true,
		print: true,
		download: true
	};
}

/** Teachers who may become the new owner: every editor (the owner cannot transfer to themselves). */
export const transferCandidates = <T extends Pick<DeckMember, 'role'>>(members: T[]): T[] => members.filter((m) => m.role === 'editor');
