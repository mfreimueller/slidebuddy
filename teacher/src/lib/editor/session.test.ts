import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const calls: { path: string; method: string; body: unknown }[] = [];
let handler: (path: string, method: string, body: unknown) => unknown = () => ({});

vi.mock('../api.js', async () => {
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
			const r = handler(path, opts.method ?? 'GET', opts.body);
			if (r instanceof Error) throw r;
			return r;
		}
	};
});

import { ApiError } from '../api.js';
import { EditorSession, PREVIEW_DELAY_MS, SAVE_DELAY_MS } from './session.svelte';

const DECK = '---\nmarp: true\n---\n\n<!-- _class: lead -->\n\n# Titel\n\n---\n\n## A\n\n- x\n- y\n\n---\n\n## B\n\n- z\n';

function setup(overrides: Partial<Record<string, unknown>> = {}) {
	calls.length = 0;
	handler = (path, method, body) => {
		if (path.endsWith('/source') && method === 'GET')
			return { slug: 'd', folder: 'F', title: 'T', markdown: DECK, revision: 3, assets: [], updatedAt: '', updatedBy: null, access: 'edit', ...overrides };
		if (path.endsWith('/source') && method === 'PUT')
			return { revision: (body as { revision: number }).revision + 1, title: 'T', slideCount: 3, exerciseSlideCount: 0 };
		if (path.endsWith('/render'))
			return { html: '<p>x</p>', css: '', kind: 'slide', exercises: [], errors: [] };
		return {};
	};
	return new EditorSession('d');
}
const puts = () => calls.filter((c) => c.method === 'PUT');
const renders = () => calls.filter((c) => c.path.endsWith('/render'));

beforeEach(() => vi.useFakeTimers());
afterEach(() => vi.useRealTimers());

describe('EditorSession', () => {
	it('loads the deck and derives the slides', async () => {
		const s = setup();
		await s.load();
		expect(s.loaded).toBe(true);
		expect(s.slideCountNow).toBe(3);
		expect(s.types).toEqual(['title', 'bullets', 'bullets']);
		expect(s.revision).toBe(3);
	});

	it('autosaves 1 s after the last change with the loaded revision', async () => {
		const s = setup();
		await s.load();
		const form = s.form;
		if (form.type !== 'title') throw new Error('title expected');
		s.selectSlide(0);
		s.setForm({ ...form, title: 'Neu' });
		expect(s.saveState).toBe('dirty');
		await vi.advanceTimersByTimeAsync(SAVE_DELAY_MS - 100);
		expect(puts()).toHaveLength(0);
		s.setForm({ ...form, title: 'Neuer' }); // restarts the timer
		await vi.advanceTimersByTimeAsync(SAVE_DELAY_MS - 100);
		expect(puts()).toHaveLength(0);
		await vi.advanceTimersByTimeAsync(200);
		expect(puts()).toHaveLength(1);
		expect(puts()[0]!.body).toMatchObject({ revision: 3 });
		expect((puts()[0]!.body as { markdown: string }).markdown).toContain('# Neuer');
		expect(s.saveState).toBe('saved');
		expect(s.revision).toBe(4);
	});

	it('debounces the preview (one render for a burst) and renders the selected slide', async () => {
		const s = setup();
		await s.load();
		await vi.advanceTimersByTimeAsync(0);
		calls.length = 0;
		s.selectSlide(1);
		await vi.advanceTimersByTimeAsync(0);
		calls.length = 0;
		for (let i = 0; i < 5; i++) s.setSlideMarkdown(`## A${i}`);
		await vi.advanceTimersByTimeAsync(PREVIEW_DELAY_MS - 10);
		expect(renders()).toHaveLength(0);
		await vi.advanceTimersByTimeAsync(20);
		expect(renders()).toHaveLength(1);
		expect(renders()[0]!.body).toMatchObject({ slide: 2 });
	});

	it('undo/redo steps back through edits; typing in one field is one step', async () => {
		const s = setup();
		await s.load();
		s.selectSlide(1);
		const f = s.form;
		if (f.type !== 'bullets') throw new Error('bullets expected');
		s.setForm({ ...f, heading: 'A1' });
		s.setForm({ ...f, heading: 'A12' });
		s.setForm({ ...f, heading: 'A123' });
		expect(s.canUndo).toBe(true);
		s.undo();
		expect(s.markdown).toBe(DECK);
		expect(s.canUndo).toBe(false);
		s.redo();
		expect(s.markdown).toContain('## A123');
	});

	it('keeps at least 50 undo steps', async () => {
		const s = setup();
		await s.load();
		for (let i = 0; i < 60; i++) s.addSlide('markdown');
		for (let i = 0; i < 60; i++) s.undo();
		expect(s.markdown).toBe(DECK);
	});

	it('inserts, moves, duplicates and deletes slides', async () => {
		const s = setup();
		await s.load();
		s.addSlide('code', 1);
		expect(s.types).toEqual(['title', 'code', 'bullets', 'bullets']);
		expect(s.selected).toBe(1);
		s.move(1, 3);
		expect(s.types).toEqual(['title', 'bullets', 'bullets', 'code']);
		s.duplicate(0);
		expect(s.slideCountNow).toBe(5);
		s.remove(1);
		expect(s.slideCountNow).toBe(4);
		expect(s.markdown.endsWith('\n')).toBe(true);
	});

	it('splits a slide with several exercises as one undo step and selects the first', async () => {
		const ex = (n: number) => '```exercise\n{"type":"open","title":"t' + n + '","prompt":"p"}\n```';
		const s = setup({ markdown: `${DECK}\n---\n\n## Q\n\n${ex(1)}\n\n${ex(2)}\n` });
		await s.load();
		s.selectSlide(3);
		const before = s.markdown;
		s.splitExerciseSlide();
		expect(s.slideCountNow).toBe(5);
		expect(s.selected).toBe(3);
		expect(s.types.slice(3)).toEqual(['exercise', 'exercise']);
		s.undo();
		expect(s.markdown).toBe(before);
		expect(s.slideCountNow).toBe(4);
		s.redo();
		expect(s.slideCountNow).toBe(5);
	});

	it('shows a conflict and discards local changes on reload', async () => {
		const s = setup();
		await s.load();
		s.setMarkdown(DECK + '\n---\n\nmine\n');
		handler = (path, method) => {
			if (method === 'PUT') return new ApiError(409, 'REVISION_CONFLICT', 'x', { revision: 9, updatedBy: 'Anna', updatedAt: '' });
			return { slug: 'd', folder: '', title: 'T', markdown: 'theirs', revision: 9, assets: [], updatedAt: '', updatedBy: 'Anna' };
		};
		await vi.advanceTimersByTimeAsync(SAVE_DELAY_MS + 10);
		expect(s.saveState).toBe('conflict');
		expect(s.conflict?.updatedBy).toBe('Anna');
		expect(s.markdown).toContain('mine');
		await s.reload();
		expect(s.markdown).toBe('theirs');
		expect(s.saveState).toBe('saved');
		expect(s.revision).toBe(9);
		expect(s.canUndo).toBe(false);
	});

	it('reports a parse error from the save with its slide', async () => {
		const s = setup();
		await s.load();
		handler = (path, method, body) =>
			method === 'PUT'
				? { revision: 4, title: 'T', slideCount: 3, exerciseSlideCount: 0, error: { message: 'bad exercise', slide: 2 } }
				: { html: '', css: '', kind: 'slide', exercises: [], errors: [] };
		s.setMarkdown(DECK + 'x');
		await vi.advanceTimersByTimeAsync(SAVE_DELAY_MS + 10);
		expect(s.saveState).toBe('error');
		expect(s.saveProblem).toMatchObject({ slide: 2, kind: 'parse', message: 'bad exercise' });
		expect(s.errorSlides.has(2)).toBe(true);
	});

	it('keeps typing that happens during a save and saves it afterwards', async () => {
		const s = setup();
		await s.load();
		let release!: () => void;
		handler = (path, method, body) =>
			method === 'PUT'
				? new Promise((res) => (release = () => res({ revision: 4, title: 'T', slideCount: 3, exerciseSlideCount: 0 })))
				: { html: '', css: '', kind: 'slide', exercises: [], errors: [] };
		s.setMarkdown(DECK + 'a');
		await vi.advanceTimersByTimeAsync(SAVE_DELAY_MS + 10);
		expect(s.saveState).toBe('saving');
		s.setMarkdown(DECK + 'ab');
		release();
		await vi.advanceTimersByTimeAsync(0);
		expect(s.saveState).toBe('dirty');
		expect(s.unsaved).toBe(true);
	});

	it('retries after a network error without losing the text', async () => {
		const s = setup();
		await s.load();
		handler = (path, method) => (method === 'PUT' ? new ApiError(0, 'NETWORK', 'offline') : { html: '', css: '', kind: 'slide', exercises: [], errors: [] });
		s.setMarkdown(DECK + 'a');
		await vi.advanceTimersByTimeAsync(SAVE_DELAY_MS + 10);
		expect(s.saveState).toBe('error');
		expect(s.saveProblem?.kind).toBe('network');
		expect(s.unsaved).toBe(true);
	});

	describe('access', () => {
		it('is read-only for `use` and takes the access from the source', async () => {
			const s = setup({ access: 'use' });
			await s.load();
			expect(s.access).toBe('use');
			expect(s.readOnly).toBe(true);
		});

		it('never changes or saves the deck', async () => {
			const s = setup({ access: 'use' });
			await s.load();
			s.selectSlide(0);
			const form = s.form;
			if (form.type !== 'title') throw new Error('title expected');
			s.setForm({ ...form, title: 'Neu' });
			s.setMarkdown('# x');
			s.undo();
			await vi.advanceTimersByTimeAsync(SAVE_DELAY_MS * 3);
			await s.flush();
			expect(s.markdown).toBe(DECK);
			expect(s.unsaved).toBe(false);
			expect(puts()).toHaveLength(0);
		});

		it('is editable for an editor and the owner', async () => {
			for (const access of ['edit', 'owner']) {
				const s = setup({ access });
				await s.load();
				expect(s.readOnly).toBe(false);
			}
		});
	});
});
