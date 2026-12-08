<script lang="ts">
	import { tick, untrack } from 'svelte';
	import { deckActions } from '#lib/deckAccess.js';
	import { DeckVersions } from '#lib/deckVersions.svelte.js';
	import { formatDateTime, t } from '#lib/i18n/index.svelte.js';
	import type { DeckSummary } from '#lib/types.js';
	import Badge from '../Badge.svelte';
	import Button from '../Button.svelte';
	import Dialog from '../Dialog.svelte';

	interface Props {
		open: boolean;
		deck: DeckSummary | null;
		/** Reloads the deck list (after a restore or a conflict). */
		ondone: () => Promise<void> | void;
	}
	let { open = $bindable(), deck, ondone }: Props = $props();

	let model = $state<DeckVersions | null>(null);
	let confirming = $state(false);
	const uid = $props.id();

	const slug = $derived(deck?.slug ?? null);
	/** Restoring changes the deck, so it needs edit access; with `use` the history is view-only. */
	const canRestore = $derived(deck ? deckActions(deck.access).restore : false);

	// One model per opening. It reads the deck's revision when restoring, so a reloaded deck list is picked up
	// without resetting the selection (the effect depends on `open` and the slug only).
	$effect(() => {
		if (!open || slug === null) return;
		const m = new DeckVersions(slug, () => deck?.revision ?? 0, () => ondone());
		model = m;
		confirming = false;
		untrack(() => void m.load());
		return () => {
			m.dispose();
			model = null;
		};
	});

	// A different selection (or a finished restore) starts without a pending confirmation.
	$effect(() => {
		void model?.selectedId;
		confirming = false;
	});

	const selected = $derived(model?.versions?.find((v) => v.id === model?.selectedId) ?? null);

	// The confirmation replaces the focused button, so focus moves along with it (but never on a mere selection).
	let moveFocus = false;
	let detailEl = $state<HTMLElement>();
	function setConfirming(value: boolean) {
		moveFocus = true;
		confirming = value;
	}
	function focusFirst(node: HTMLElement) {
		if (moveFocus) node.querySelector('button')?.focus();
		moveFocus = false;
	}

	async function restore() {
		confirming = false;
		await model?.restore();
		await tick();
		// The buttons were disabled meanwhile, which drops the focus.
		if (document.activeElement === document.body || document.activeElement?.tagName === 'DIALOG') detailEl?.querySelector<HTMLElement>('.actions button')?.focus();
	}
</script>

<Dialog bind:open title={t.decks.versions.title(deck?.title ?? '')} width={920}>
	<p class="t-body-m muted">{t.decks.versions.intro}</p>
	{#if !model || (!model.versions && !model.listError)}
		<p class="t-body-m muted" role="status">{t.common.loading}</p>
	{:else if model.listError}
		<p class="t-body-m error" role="alert">{model.listError}</p>
		<div class="actions"><Button variant="secondary" onclick={() => model?.load()}>{t.decks.versions.retry}</Button></div>
	{:else if model.versions?.length === 0}
		<p class="t-body-m empty">{t.decks.versions.empty}</p>
	{:else if model.versions}
		<div class="layout">
			<ul class="list" aria-label={t.decks.versions.listLabel}>
				{#each model.versions as v (v.id)}
					<li>
						<button type="button" class="version" aria-current={v.id === model.selectedId ? 'true' : undefined} onclick={() => model?.select(v.id)}>
							<span class="t-label-m">{formatDateTime(v.savedAt)}</span>
							<span class="t-body-s meta">
								{v.savedBy ?? t.decks.versions.importedBy}
								{#if v.savedVia === 'agent'}<Badge tone="info">{t.decks.versions.agent}</Badge>{/if}
								· {t.decks.versions.slides(v.slideCount)}
							</span>
						</button>
					</li>
				{/each}
			</ul>
			<div class="detail" bind:this={detailEl}>
				{#if model.selectedId === null}
					<p class="t-body-m muted">{t.decks.versions.noSelection}</p>
				{:else if model.detailLoading}
					<p class="t-body-m muted" role="status">{t.common.loading}</p>
				{:else if model.detailError}
					<p class="t-body-m error" role="alert">{model.detailError}</p>
					<div class="actions"><Button variant="secondary" onclick={() => model?.selectedId != null && model.select(model.selectedId)}>{t.decks.versions.retry}</Button></div>
				{:else if model.detail}
					<!-- Plain text only: the Markdown is never rendered as HTML. -->
					<label class="t-label-s" for="{uid}-md">{t.decks.versions.markdownLabel}</label>
					<textarea id="{uid}-md" readonly rows="14" value={model.detail.markdown}></textarea>
					{#if !canRestore}
						<!-- view only -->
					{:else if confirming && selected}
						<p class="t-body-m"><strong>{t.decks.versions.restoreConfirm(formatDateTime(selected.savedAt))}</strong></p>
						<div class="actions" use:focusFirst>
							<Button variant="secondary" onclick={() => setConfirming(false)}>{t.common.cancel}</Button>
							<Button loading={model.restoring} onclick={restore}>{t.decks.versions.restore}</Button>
						</div>
					{:else}
						<div class="actions" use:focusFirst>
							<Button loading={model.restoring} onclick={() => setConfirming(true)}>{t.decks.versions.restore}</Button>
						</div>
					{/if}
				{/if}
				{#if model.restoreError}<p class="t-body-s error" role="alert">{model.restoreError}</p>{/if}
				{#if model.notice}<p class="t-body-s ok" role="status">{model.notice}</p>{/if}
			</div>
		</div>
	{/if}
	<div class="actions">
		<Button variant="secondary" onclick={() => (open = false)}>{t.decks.versions.close}</Button>
	</div>
</Dialog>

<style>
	.muted {
		color: var(--color-text-muted);
	}
	.error {
		color: var(--color-text-danger);
	}
	.ok {
		color: var(--color-text-correct);
	}
	.empty {
		padding: var(--space-6);
		border: var(--border-width-thin) dashed var(--color-border-strong);
		border-radius: var(--radius-lg);
		text-align: center;
		color: var(--color-text-muted);
	}
	.layout {
		display: grid;
		grid-template-columns: minmax(220px, 1fr) 2fr;
		gap: var(--space-5);
		min-width: 0;
	}
	.list {
		display: flex;
		flex-direction: column;
		gap: var(--space-2);
		max-height: 420px;
		margin: 0;
		padding: 0;
		overflow-y: auto;
		list-style: none;
	}
	.version {
		display: flex;
		flex-direction: column;
		gap: 2px;
		width: 100%;
		padding: var(--space-3) var(--space-4);
		border: var(--border-width-thin) solid var(--color-border-default);
		border-radius: var(--radius-md);
		background: var(--color-bg-surface);
		text-align: left;
		cursor: pointer;
	}
	.version:hover {
		background: var(--color-bg-subtle);
	}
	.version[aria-current='true'] {
		border-color: var(--color-border-selected);
		background: var(--color-bg-selected);
	}
	.meta {
		display: flex;
		flex-wrap: wrap;
		align-items: center;
		gap: var(--space-2);
		color: var(--color-text-muted);
	}
	.detail {
		display: flex;
		flex-direction: column;
		gap: var(--space-3);
		min-width: 0;
	}
	textarea {
		padding: 10px 12px;
		border: var(--border-width-default) solid var(--color-border-strong);
		border-radius: var(--radius-md);
		background: var(--color-bg-page);
		font: 400 13px/18px var(--font-mono);
		resize: vertical;
	}
	.actions {
		display: flex;
		justify-content: flex-end;
		gap: var(--space-3);
	}
	@media (max-width: 700px) {
		.layout {
			grid-template-columns: 1fr;
		}
		.list {
			max-height: 200px;
		}
	}
</style>
