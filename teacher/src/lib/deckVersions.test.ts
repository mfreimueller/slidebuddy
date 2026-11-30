import { beforeEach, describe, expect, it, vi } from 'vitest';

const calls: { path: string; method: string; body: unknown }[] = [];
let handler: (path: string, method: string, body: unknown) => unknown | Promise<unknown> = () => ({});

vi.mock('./api.js', async () => {
	class ApiError extends Error {
		constructor(
			public status: number,
			public code: string,
			message: string,
			public data: Record<string, unknown> = {}
		) {
			super(message);
		}
	}
	return {
		ApiError,
		api: async (path: string, opts: { method?: string; body?: unknown } = {}) => {
			calls.push({ path, method: opts.method ?? 'GET', body: opts.body });
			const r = await handler(path, opts.method ?? 'GET', opts.body);
			if (r instanceof Error) throw r;
			return r;
		}
	};
});

import { ApiError } from './api.js';
import { DeckVersions } from './deckVersions.svelte';
import { de } from './i18n/de.js';
import { en } from './i18n/en.js';
import { t } from './i18n/index.svelte.js';
import type { DeckVersionInfo } from './types.js';

const info = (id: number, over: Partial<DeckVersionInfo> = {}): DeckVersionInfo => ({
	id,
	revision: id,
	title: 'T',
	slideCount: 3,
	savedAt: '2026-01-01T10:00:00Z',
	savedBy: 'Anna',
	savedVia: 'teacher',
	...over
});

/** A promise settled from outside, to answer requests out of order. */
function deferred<T>() {
	let resolve!: (v: T) => void;
	const promise = new Promise<T>((r) => (resolve = r));
	return { promise, resolve };
}

let revision = 7;
let changed = 0;
function make() {
	return new DeckVersions('my deck', () => revision, () => void changed++);
}

beforeEach(() => {
	calls.length = 0;
	revision = 7;
	changed = 0;
	handler = (path) => {
		if (path.endsWith('/versions')) return [info(2), info(1, { savedBy: null })];
		const id = Number(path.split('/').pop());
		return { ...info(id), markdown: `md ${id}` };
	};
});

describe('DeckVersions', () => {
	it('loads the list and selects the newest version', async () => {
		const m = make();
		await m.load();
		expect(calls[0].path).toBe('/teacher/decks/my%20deck/versions');
		expect(m.versions?.map((v) => v.id)).toEqual([2, 1]);
		expect(m.selectedId).toBe(2);
		expect(m.detail?.markdown).toBe('md 2');
	});

	it('has an empty state without a selection', async () => {
		handler = () => [];
		const m = make();
		await m.load();
		expect(m.versions).toEqual([]);
		expect(m.selectedId).toBeNull();
	});

	it('reports a failed list', async () => {
		handler = () => new ApiError(500, 'ERROR', 'boom');
		const m = make();
		await m.load();
		expect(m.listError).toBeTruthy();
		expect(m.versions).toBeNull();
	});

	it('reports a failed version and keeps the list', async () => {
		const m = make();
		await m.load();
		handler = () => new ApiError(404, 'VERSION_NOT_FOUND', 'gone');
		await m.select(1);
		expect(m.detail).toBeNull();
		expect(m.detailError).toBeTruthy();
		expect(m.versions).toHaveLength(2);
	});

	it('never shows the Markdown of a version that is no longer selected', async () => {
		const m = make();
		await m.load();
		const slow = deferred<unknown>();
		handler = (path) => (path.endsWith('/versions/1') ? slow.promise : { ...info(2), markdown: 'md 2' });
		const first = m.select(1);
		await m.select(2);
		slow.resolve({ ...info(1), markdown: 'md 1' });
		await first;
		expect(m.selectedId).toBe(2);
		expect(m.detail?.markdown).toBe('md 2');
		expect(m.detailLoading).toBe(false);
	});

	it('ignores a response after dispose', async () => {
		const slow = deferred<unknown>();
		handler = () => slow.promise;
		const m = make();
		const p = m.load();
		m.dispose();
		slow.resolve([info(1)]);
		await p;
		expect(m.versions).toBeNull();
	});

	it('restores onto the revision of the deck list, then refreshes list and versions', async () => {
		const m = make();
		await m.load();
		await m.select(1);
		handler = (path, method) => {
			if (method === 'POST') return { revision: 8, title: 'T', slideCount: 3, exerciseSlideCount: 0 };
			if (path.endsWith('/versions')) return [info(3), info(2), info(1)];
			return { ...info(1), markdown: 'md 1' };
		};
		calls.length = 0;
		await m.restore();
		expect(calls[0]).toEqual({ path: '/teacher/decks/my%20deck/versions/1/restore', method: 'POST', body: { revision: 7 } });
		expect(changed).toBe(1);
		expect(m.versions).toHaveLength(3);
		expect(m.selectedId).toBe(1);
		expect(m.notice).toBe(t.decks.versions.restored);
		expect(m.restoreError).toBeNull();
		expect(m.restoring).toBe(false);
	});

	it('shows the error of a restored version that does not render', async () => {
		const m = make();
		await m.load();
		handler = (path, method) =>
			method === 'POST' ? { revision: 8, title: 'T', slideCount: 3, exerciseSlideCount: 0, error: { message: 'Slide 2 is bad', slide: 2 } } : [info(2)];
		await m.restore();
		expect(m.restoreError).toContain('Slide 2 is bad');
		expect(m.notice).toBeNull();
	});

	it('on a revision conflict reloads the data and does not retry', async () => {
		const m = make();
		await m.load();
		handler = (path, method) => {
			if (method === 'POST') return new ApiError(409, 'REVISION_CONFLICT', 'changed', { revision: 9 });
			return [info(2)];
		};
		calls.length = 0;
		await m.restore();
		expect(calls.filter((c) => c.method === 'POST')).toHaveLength(1);
		expect(changed).toBe(1);
		expect(calls.some((c) => c.path.endsWith('/versions') && c.method === 'GET')).toBe(true);
		expect(m.restoreError).toBe(t.decks.versions.changedMeanwhile);
	});

	it('shows other restore errors', async () => {
		const m = make();
		await m.load();
		handler = (path, method) => (method === 'POST' ? new ApiError(500, 'ERROR', 'boom') : [info(2)]);
		await m.restore();
		expect(m.restoreError).toBeTruthy();
		expect(changed).toBe(0);
	});

	it('does not start a second restore while one runs', async () => {
		const m = make();
		await m.load();
		const slow = deferred<unknown>();
		handler = (path, method) => (method === 'POST' ? slow.promise : [info(2)]);
		calls.length = 0;
		const a = m.restore();
		await m.restore();
		slow.resolve({ revision: 8, title: 'T', slideCount: 3, exerciseSlideCount: 0 });
		await a;
		expect(calls.filter((c) => c.method === 'POST')).toHaveLength(1);
	});
});

describe('agent texts', () => {
	it('names the owner of the agent or falls back', () => {
		expect(de.editor.conflict.agentText('Anna')).toBe('Ein Agent von Anna hat diesen Foliensatz gerade geändert.');
		expect(de.editor.conflict.agentText(null)).toBe('Ein Agent hat diesen Foliensatz gerade geändert.');
		expect(en.editor.conflict.agentText('Anna')).toBe('Anna’s agent just changed this deck.');
		expect(en.editor.conflict.agentText(null)).toBe('An agent just changed this deck.');
		expect(de.decks.editedByAgent('vor 5 Min.', 'Anna')).toBe('bearbeitet vor 5 Min. von Anna (Agent)');
		expect(en.decks.editedByAgent('5 min ago', 'Anna')).toBe('edited 5 min ago by Anna (agent)');
	});
});
