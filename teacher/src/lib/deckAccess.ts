// Pure helpers for deck access (docs/spec-ownership-public-auth.md §3.2, §3.5): which decks the list shows under a
// filter chip, which actions an access level allows, and how the editor derives its own access from the member list.
import type { DeckMember, DeckSummary } from './types.js';

export type DeckAccess = DeckSummary['access'];
export type DeckFilter = 'all' | DeckAccess;

export const DECK_FILTERS: readonly DeckFilter[] = ['all', 'owner', 'edit', 'use'];

/** Decks matching the chip: `owner` = mine, `edit` = shared with me (as editor), `use` = only through a course. */
export function filterByAccess<T extends Pick<DeckSummary, 'access'>>(decks: T[], filter: DeckFilter): T[] {
	return filter === 'all' ? decks : decks.filter((d) => d.access === filter);
}

/** How many decks each chip would show. */
export function accessCounts(decks: Pick<DeckSummary, 'access'>[]): Record<DeckFilter, number> {
	const counts: Record<DeckFilter, number> = { all: decks.length, owner: 0, edit: 0, use: 0 };
	for (const d of decks) counts[d.access]++;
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
	/** Always available with `use`. */
	duplicate: boolean;
	present: boolean;
	print: boolean;
	download: boolean;
}

export function deckActions(access: DeckAccess): DeckActions {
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
		duplicate: true,
		present: true,
		print: true,
		download: true
	};
}

/** Teachers who may become the new owner: every editor (the owner cannot transfer to themselves). */
export const transferCandidates = <T extends Pick<DeckMember, 'role'>>(members: T[]): T[] => members.filter((m) => m.role === 'editor');
