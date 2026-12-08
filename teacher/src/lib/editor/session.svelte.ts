// State of one open deck in the editor: the Markdown (single source of truth), undo/redo, autosave,
// conflict handling and the debounced preview. Components talk to this class only.
import { ApiError, api } from '../api.js';
import { deckActions, type DeckAccess } from '../deckAccess.js';
import { errorText } from '../i18n/index.svelte.js';
import type {
	DeckAssetInfo,
	DeckSourceResponse,
	Exercise,
	RenderSlideResponse,
	RevisionConflictData,
	SaveDeckSourceResponse,
	SlideKind
} from '../types.js';
import { convertForm } from './convert';
import { analyze, fromForm, type Form, type SlideType } from './forms';
import { History } from './history';
import { slideAtOffset, slideOffsets } from './offsets';
import { deleteSlide, duplicateSlide, insertSlide, moveSlide, setSlide, splitExerciseSlide } from './deck';
import { joinDeck, splitDeck } from './split';
import type { TemplateKind } from './templates';

export type SaveState = 'saved' | 'saving' | 'dirty' | 'error' | 'conflict';
export type EditorMode = 'form' | 'markdown';
export type NewSlideKind = TemplateKind | 'markdown';

export interface SaveProblem {
	message: string;
	/** 1-based authoring slide, null for the deck as a whole. */
	slide: number | null;
	/** `parse`: stored but does not render; `network`: not stored (will be retried). */
	kind: 'parse' | 'network';
}

export const SAVE_DELAY_MS = 1000;
export const PREVIEW_DELAY_MS = 300;
const RETRY_DELAY_MS = 5000;

export class EditorSession {
	readonly slug: string;
	loaded = $state(false);
	loadError = $state<string | null>(null);

	markdown = $state('');
	savedMarkdown = '';
	revision = 0;
	title = $state('');
	folder = $state('');
	slideCount = $state(0);
	exerciseSlideCount = $state(0);
	assets = $state<DeckAssetInfo[]>([]);

	/** What the signed-in teacher may do with this deck (from the source response). */
	access = $state<DeckAccess>('edit');
	/** `use` access: the deck is shown but never changed or saved. */
	readonly readOnly = $derived(!deckActions(this.access).edit);

	mode = $state<EditorMode>('form');
	selected = $state(0);
	/** Edit the selected slide as Markdown although it is (or could be) a form. */
	slideAsMarkdown = $state(false);
	/** Where the whole-deck Markdown editor should scroll to (nonce makes repeated jumps work). */
	scrollRequest = $state<{ offset: number; nonce: number } | null>(null);

	saveState = $state<SaveState>('saved');
	saveProblem = $state<SaveProblem | null>(null);
	savedAt = $state<Date | null>(null);
	conflict = $state<RevisionConflictData | null>(null);

	previewHtml = $state('');
	previewCss = $state('');
	previewKind = $state<SlideKind>('slide');
	previewExercises = $state<Exercise[]>([]);
	previewLoading = $state(false);
	previewError = $state<string | null>(null);
	renderErrors = $state<{ slide: number | null; message: string }[]>([]);

	private history = new History();
	private historyTick = $state(0);

	readonly parts = $derived(splitDeck(this.markdown));
	readonly slideCountNow = $derived(this.parts.slides.length);
	readonly slideMds = $derived(this.parts.slides.map((s) => s.md));
	readonly analyses = $derived(this.slideMds.map((md) => analyze(md)));
	readonly types = $derived(this.analyses.map((a) => a.form.type));
	readonly currentMd = $derived(this.slideMds[this.selected] ?? '');
	readonly analysis = $derived(this.analyses[this.selected] ?? analyze(''));
	/** The form being edited: the one the last form edit produced, as long as the slide is unchanged. */
	private produced = $state<{ md: string; form: Form } | null>(null);
	readonly form = $derived<Form>(
		this.produced && this.produced.md === this.currentMd ? this.produced.form : this.analysis.form
	);
	/** Slide numbers (1-based) the server could not render. */
	readonly errorSlides = $derived(
		new Set(
			[...this.renderErrors.map((e) => e.slide), this.saveProblem?.kind === 'parse' ? this.saveProblem.slide : null].filter(
				(n): n is number => n !== null
			)
		)
	);
	readonly unsaved = $derived(this.markdown !== this.savedMarkdown || this.saveState === 'saving');
	readonly canUndo = $derived(this.historyTick >= 0 && this.history.canUndo);
	readonly canRedo = $derived(this.historyTick >= 0 && this.history.canRedo);

	private saveTimer: ReturnType<typeof setTimeout> | undefined;
	private previewTimer: ReturnType<typeof setTimeout> | undefined;
	private previewSeq = 0;
	private saving: Promise<void> | null = null;
	private scrollNonce = 0;

	constructor(slug: string) {
		this.slug = slug;
	}

	private get base(): string {
		return `/teacher/decks/${encodeURIComponent(this.slug)}`;
	}

	dispose(): void {
		clearTimeout(this.saveTimer);
		clearTimeout(this.previewTimer);
		this.previewSeq++;
	}

	// ----------------------------------------------------------------------------- loading

	async load(): Promise<void> {
		try {
			const src = await api<DeckSourceResponse>(`${this.base}/source`);
			this.adopt(src);
			this.loadError = null;
			this.loaded = true;
			this.schedulePreview(0);
		} catch (e) {
			this.loadError = errorText(e);
		}
	}

	/** Discards the local state and takes the server's (after a conflict). */
	async reload(): Promise<void> {
		clearTimeout(this.saveTimer);
		await this.saving;
		const src = await api<DeckSourceResponse>(`${this.base}/source`);
		this.adopt(src);
		this.history.clear();
		this.historyTick++;
		this.conflict = null;
		this.schedulePreview(0);
	}

	private adopt(src: DeckSourceResponse): void {
		this.access = src.access;
		this.markdown = src.markdown;
		this.savedMarkdown = src.markdown;
		this.revision = src.revision;
		this.title = src.title;
		this.folder = src.folder;
		this.assets = src.assets;
		this.selected = Math.min(this.selected, splitDeck(src.markdown).slides.length - 1);
		this.produced = null;
		this.saveState = src.error ? 'error' : 'saved';
		this.saveProblem = src.error ? { ...src.error, kind: 'parse' } : null;
	}

	// ----------------------------------------------------------------------------- editing

	private commit(next: string, key: string | null): void {
		if (this.readOnly || next === this.markdown) return;
		this.history.record(this.markdown, key);
		this.historyTick++;
		this.apply(next);
	}

	private apply(next: string): void {
		if (this.readOnly) return;
		this.markdown = next;
		if (this.selected >= this.slideCountNow) this.selected = Math.max(0, this.slideCountNow - 1);
		if (this.saveState !== 'conflict' && this.saveState !== 'saving') this.saveState = 'dirty';
		this.scheduleSave(SAVE_DELAY_MS);
		this.schedulePreview(PREVIEW_DELAY_MS);
	}

	/** Replaces the whole deck (Markdown mode). */
	setMarkdown(md: string): void {
		this.commit(md, 'deck');
	}

	/** Replaces the Markdown of the selected slide (slide Markdown editor). */
	setSlideMarkdown(md: string): void {
		this.commit(joinDeck(setSlide(this.parts, this.selected, md)), `md:${this.selected}`);
	}

	/** Applies an edit made in a form. */
	setForm(form: Form): void {
		const md = fromForm(form);
		this.produced = { md, form };
		this.commit(joinDeck(setSlide(this.parts, this.selected, md)), `form:${this.selected}`);
	}

	convertType(target: SlideType): void {
		const converted = convertForm(this.form, target);
		if (converted) this.setForm(converted);
	}

	addSlide(kind: NewSlideKind, at = this.selected + 1): void {
		const index = Math.max(0, Math.min(at, this.slideCountNow));
		this.commit(joinDeck(insertSlide(this.parts, index, kind === 'markdown' ? '## Überschrift' : kind)), null);
		this.selectSlide(index);
	}

	duplicate(index = this.selected): void {
		this.commit(joinDeck(duplicateSlide(this.parts, index)), null);
		this.selectSlide(index + 1);
	}

	remove(index = this.selected): void {
		if (this.slideCountNow <= 1) return;
		this.commit(joinDeck(deleteSlide(this.parts, index)), null);
		this.selectSlide(Math.min(index, this.slideCountNow - 1));
	}

	/** Splits the selected exercise slide into one slide per exercise (a single undo step). */
	splitExerciseSlide(index = this.selected): void {
		this.commit(joinDeck(splitExerciseSlide(this.parts, index)), null);
		this.selectSlide(index);
	}

	move(from: number, to: number): void {
		if (from === to) return;
		this.commit(joinDeck(moveSlide(this.parts, from, to)), null);
		this.selectSlide(to);
	}

	undo(): void {
		const prev = this.history.undo(this.markdown);
		if (prev === null) return;
		this.historyTick++;
		this.apply(prev);
	}

	redo(): void {
		const next = this.history.redo(this.markdown);
		if (next === null) return;
		this.historyTick++;
		this.apply(next);
	}

	// --------------------------------------------------------------------------- navigation

	selectSlide(index: number, opts: { scroll?: boolean } = {}): void {
		const i = Math.max(0, Math.min(index, this.slideCountNow - 1));
		const changed = i !== this.selected;
		this.selected = i;
		if (changed) this.slideAsMarkdown = false;
		if (opts.scroll) this.scrollRequest = { offset: slideOffsets(this.parts)[i] ?? 0, nonce: ++this.scrollNonce };
		if (changed) {
			this.schedulePreview(0);
			if (this.unsaved) void this.flush();
		}
	}

	/** The cursor of the whole-deck editor moved: follow it without scrolling. */
	selectByOffset(pos: number): void {
		const i = slideAtOffset(this.parts, pos);
		if (i !== this.selected) this.selectSlide(i);
	}

	setMode(mode: EditorMode): void {
		if (this.readOnly || mode === this.mode) return;
		this.mode = mode;
		if (mode === 'markdown') this.scrollRequest = { offset: slideOffsets(this.parts)[this.selected] ?? 0, nonce: ++this.scrollNonce };
		void this.flush();
	}

	// -------------------------------------------------------------------------------- assets

	async uploadImage(file: File): Promise<DeckAssetInfo> {
		if (this.readOnly) throw new ApiError(403, 'DECK_FORBIDDEN', 'Read only.');
		const body = new FormData();
		body.append('file', file);
		const info = await api<DeckAssetInfo>(`${this.base}/assets`, { method: 'POST', body });
		this.assets = [...this.assets.filter((a) => a.path !== info.path), info];
		return info;
	}

	// ---------------------------------------------------------------------------------- save

	private scheduleSave(delay: number): void {
		if (this.readOnly) return;
		clearTimeout(this.saveTimer);
		this.saveTimer = setTimeout(() => void this.flush(), delay);
	}

	/** Saves now (if there is anything to save). Resolves when the server answered. */
	async flush(): Promise<void> {
		clearTimeout(this.saveTimer);
		if (this.readOnly) return;
		if (this.saving) {
			await this.saving;
			if (this.markdown === this.savedMarkdown || this.saveState === 'conflict') return;
		}
		if (this.markdown === this.savedMarkdown && this.saveState !== 'error') return;
		if (this.saveState === 'conflict') return;
		this.saving = this.save().finally(() => (this.saving = null));
		await this.saving;
	}

	private async save(): Promise<void> {
		const md = this.markdown;
		this.saveState = 'saving';
		try {
			const res = await api<SaveDeckSourceResponse>(`${this.base}/source`, {
				method: 'PUT',
				body: { markdown: md, revision: this.revision }
			});
			this.revision = res.revision;
			this.savedMarkdown = md;
			this.title = res.title;
			this.slideCount = res.slideCount;
			this.exerciseSlideCount = res.exerciseSlideCount;
			this.savedAt = new Date();
			this.saveProblem = res.error ? { ...res.error, kind: 'parse' } : null;
			this.saveState = res.error ? 'error' : 'saved';
			if (this.markdown !== md) {
				this.saveState = 'dirty';
				this.scheduleSave(SAVE_DELAY_MS);
			}
		} catch (e) {
			if (e instanceof ApiError && e.status === 409 && e.code === 'REVISION_CONFLICT') {
				this.conflict = e.data as unknown as RevisionConflictData;
				this.saveState = 'conflict';
				return;
			}
			this.saveProblem = { message: errorText(e), slide: null, kind: 'network' };
			this.saveState = 'error';
			this.scheduleSave(RETRY_DELAY_MS);
		}
	}

	// -------------------------------------------------------------------------------- preview

	schedulePreview(delay: number): void {
		clearTimeout(this.previewTimer);
		this.previewLoading = true;
		this.previewTimer = setTimeout(() => void this.runPreview(), delay);
	}

	private async runPreview(): Promise<void> {
		const seq = ++this.previewSeq;
		try {
			const res = await api<RenderSlideResponse>(`${this.base}/render`, {
				method: 'POST',
				body: { markdown: this.markdown, slide: this.selected + 1 }
			});
			if (seq !== this.previewSeq) return;
			this.previewHtml = res.html;
			this.previewCss = res.css;
			this.previewKind = res.kind;
			this.previewExercises = res.exercises;
			this.renderErrors = res.errors;
			this.previewError = null;
		} catch (e) {
			if (seq !== this.previewSeq) return;
			this.previewError = errorText(e);
		} finally {
			if (seq === this.previewSeq) this.previewLoading = false;
		}
	}
}
