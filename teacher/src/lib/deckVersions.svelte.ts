// State and requests of the deck history dialog. The component only renders this.
import { api, ApiError } from './api.js';
import { errorText, t } from './i18n/index.svelte.js';
import type { DeckVersion, DeckVersionInfo, SaveDeckSourceResponse } from './types.js';

export class DeckVersions {
	versions = $state<DeckVersionInfo[] | null>(null);
	listError = $state<string | null>(null);
	selectedId = $state<number | null>(null);
	detail = $state<DeckVersion | null>(null);
	detailLoading = $state(false);
	detailError = $state<string | null>(null);
	restoring = $state(false);
	/** A failed restore, or a restored version that does not render. */
	restoreError = $state<string | null>(null);
	/** Shown after a successful restore. */
	notice = $state<string | null>(null);

	private readonly base: string;
	/** Bumped for every request of a kind; a response only counts while its number is still the latest. */
	private listSeq = 0;
	private detailSeq = 0;
	private closed = false;

	/** `getRevision` returns the revision of the deck as the deck list loaded it. */
	constructor(
		slug: string,
		private getRevision: () => number,
		/** Called after a restore and after a conflict: the deck list has to be loaded again. */
		private onchanged: () => Promise<void> | void
	) {
		this.base = `/teacher/decks/${encodeURIComponent(slug)}/versions`;
	}

	/** Stops all pending responses from changing the state. */
	dispose(): void {
		this.closed = true;
	}

	async load(keepSelection = false): Promise<void> {
		const seq = ++this.listSeq;
		this.listError = null;
		try {
			const list = await api<DeckVersionInfo[]>(this.base);
			if (this.closed || seq !== this.listSeq) return;
			this.versions = list;
			const keep = keepSelection && list.some((v) => v.id === this.selectedId);
			if (keep) return;
			this.selectedId = null;
			this.detail = null;
			this.detailError = null;
			this.detailLoading = false;
			this.detailSeq++;
			if (list[0]) await this.select(list[0].id);
		} catch (e) {
			if (this.closed || seq !== this.listSeq) return;
			this.listError = errorText(e, t.decks.versions.loadFailed);
		}
	}

	async select(id: number): Promise<void> {
		const seq = ++this.detailSeq;
		this.selectedId = id;
		this.detail = null;
		this.detailError = null;
		this.detailLoading = true;
		this.restoreError = null;
		this.notice = null;
		try {
			const v = await api<DeckVersion>(`${this.base}/${id}`);
			if (this.closed || seq !== this.detailSeq) return;
			this.detail = v;
		} catch (e) {
			if (this.closed || seq !== this.detailSeq) return;
			this.detailError = errorText(e, t.decks.versions.versionFailed);
		} finally {
			if (!this.closed && seq === this.detailSeq) this.detailLoading = false;
		}
	}

	/** Restores the selected version onto the deck's current revision. Never retries. */
	async restore(): Promise<void> {
		if (this.selectedId === null || this.restoring) return;
		const id = this.selectedId;
		this.restoring = true;
		this.restoreError = null;
		this.notice = null;
		try {
			const res = await api<SaveDeckSourceResponse>(`${this.base}/${id}/restore`, {
				method: 'POST',
				body: { revision: this.getRevision() }
			});
			await this.refresh();
			if (this.closed) return;
			// A version that does not render is stored anyway; show the returned error, not a success.
			if (res.error) this.restoreError = t.decks.versions.restoreRendered(res.error.message);
			else this.notice = t.decks.versions.restored;
		} catch (e) {
			if (this.closed) return;
			if (e instanceof ApiError && e.status === 409 && e.code === 'REVISION_CONFLICT') {
				await this.refresh();
				if (!this.closed) this.restoreError = t.decks.versions.changedMeanwhile;
			} else {
				this.restoreError = errorText(e, t.decks.versions.restoreFailed);
			}
		} finally {
			if (!this.closed) this.restoring = false;
		}
	}

	private async refresh(): Promise<void> {
		try {
			await this.onchanged();
		} catch {
			// The list shows its own error; the versions below are still worth reloading.
		}
		await this.load(true);
	}
}
