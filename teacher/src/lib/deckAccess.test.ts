import { describe, expect, it } from 'vitest';
import { accessCounts, deckActions, filterByAccess, folderActionPreview, transferCandidates } from './deckAccess.js';

const decks = [
	{ access: 'owner' as const, public: false },
	{ access: 'edit' as const, public: false },
	{ access: 'use' as const, public: false },
	{ access: 'owner' as const, public: true },
	{ access: 'use' as const, public: true }
];

describe('filterByAccess', () => {
	it('shows everything for "all"', () => {
		expect(filterByAccess(decks, 'all')).toHaveLength(5);
	});
	it('maps the chips to the access levels', () => {
		expect(filterByAccess(decks, 'owner')).toHaveLength(2);
		expect(filterByAccess(decks, 'edit')).toEqual([{ access: 'edit', public: false }]);
	});
	it('keeps "via courses" to non-public decks, so other teachers\' public decks only show under "public"', () => {
		expect(filterByAccess(decks, 'use')).toEqual([{ access: 'use', public: false }]);
	});
	it('lists every public deck under "public", mine and other teachers\'', () => {
		expect(filterByAccess(decks, 'public')).toEqual([
			{ access: 'owner', public: true },
			{ access: 'use', public: true }
		]);
	});
});

describe('accessCounts', () => {
	it('counts per level and in total', () => {
		expect(accessCounts(decks)).toEqual({ all: 5, owner: 2, edit: 1, use: 1, public: 2 });
		expect(accessCounts([])).toEqual({ all: 0, owner: 0, edit: 0, use: 0, public: 0 });
	});
});

describe('deckActions', () => {
	it('lets the owner do everything', () => {
		const a = deckActions('owner');
		expect(a).toMatchObject({ edit: true, rename: true, changeFolder: true, delete: true, manageMembers: true, viewMembers: true, leave: false });
	});
	it('lets an editor change the deck and leave it, but not delete or manage members', () => {
		const a = deckActions('edit');
		expect(a).toMatchObject({ edit: true, rename: true, changeFolder: true, restore: true, delete: false, manageMembers: false, viewMembers: true, leave: true });
	});
	it('lets a course-only user read, present, print and duplicate', () => {
		const a = deckActions('use');
		expect(a).toMatchObject({ edit: false, rename: false, changeFolder: false, restore: false, delete: false, manageMembers: false, viewMembers: false, leave: false });
		expect(a).toMatchObject({ duplicate: true, present: true, print: true, download: true });
	});
	it('lets only the owner manage the public link; others see it when the deck is public', () => {
		expect(deckActions('owner').managePublic).toBe(true);
		expect(deckActions('edit').managePublic).toBe(false);
		expect(deckActions('use', true).managePublic).toBe(false);
		expect(deckActions('use').openShare).toBe(false);
		expect(deckActions('use', true).openShare).toBe(true);
		expect(deckActions('edit').openShare).toBe(true);
	});
});

describe('transferCandidates', () => {
	it('offers the editors only', () => {
		const list = [
			{ teacherId: 1, role: 'owner' as const },
			{ teacherId: 2, role: 'editor' as const }
		];
		expect(transferCandidates(list)).toEqual([{ teacherId: 2, role: 'editor' }]);
	});
});

describe('folderActionPreview', () => {
	const fd = [
		{ access: 'owner' as const, public: false, folder: 'A/B' },
		{ access: 'owner' as const, public: true, folder: 'A' },
		{ access: 'edit' as const, public: false, folder: 'A/C' },
		{ access: 'use' as const, public: true, folder: 'A/C' },
		{ access: 'owner' as const, public: false, folder: 'X' }
	];
	it('counts decks in the folder and below', () => {
		expect(folderActionPreview(fd, ['A'], 'delete')).toEqual({ total: 4, willChange: 2, skipped: 2 });
	});
	it('public ignores decks already public, private ignores private ones', () => {
		expect(folderActionPreview(fd, ['A'], 'public')).toEqual({ total: 4, willChange: 1, skipped: 1 });
		expect(folderActionPreview(fd, ['A'], 'private')).toEqual({ total: 4, willChange: 1, skipped: 1 });
	});
	it('move also allows editors', () => {
		expect(folderActionPreview(fd, ['A'], 'move')).toEqual({ total: 4, willChange: 3, skipped: 1 });
	});
	it('handles subfolders and the empty folder', () => {
		expect(folderActionPreview(fd, ['A', 'C'], 'move')).toEqual({ total: 2, willChange: 1, skipped: 1 });
		expect(folderActionPreview(fd, ['Z'], 'move')).toEqual({ total: 0, willChange: 0, skipped: 0 });
	});
});
