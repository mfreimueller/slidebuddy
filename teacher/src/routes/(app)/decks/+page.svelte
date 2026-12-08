<script lang="ts">
	import { onMount } from 'svelte';
	import { api } from '#lib/api.js';
	import { errorText, t } from '#lib/i18n/index.svelte.js';
	import Button from '#lib/components/Button.svelte';
	import ConfirmDialog from '#lib/components/ConfirmDialog.svelte';
	import DeckFormDialog from '#lib/components/decks/DeckFormDialog.svelte';
	import DeckMembersDialog from '#lib/components/decks/DeckMembersDialog.svelte';
	import DeckHistoryDialog from '#lib/components/decks/DeckHistoryDialog.svelte';
	import DeckRow from '#lib/components/decks/DeckRow.svelte';
	import Icon from '#lib/components/Icon.svelte';
	import PageHeader from '#lib/components/PageHeader.svelte';
	import { accessCounts, DECK_FILTERS, filterByAccess, type DeckFilter } from '#lib/deckAccess.js';
	import { childFolders, groupDecks, inFolder } from '#lib/decks.js';
	import { downloadAllDecks, downloadDeck } from '#lib/deckDownload.js';
	import { presentDeck } from '#lib/presentDeck.js';
	import type { DeckListing, DeckSummary, PresentationListItem } from '#lib/types.js';

	let listing = $state<DeckListing | null>(null);
	let running = $state<PresentationListItem[]>([]);
	let loadError = $state<string | null>(null);
	let starting = $state<string | null>(null);
	let actionError = $state<string | null>(null);
	let query = $state('');
	let folderPath = $state<string[]>([]);
	let access = $state<DeckFilter>('all');

	let formOpen = $state(false);
	let formMode = $state<'new' | 'rename' | 'folder'>('new');
	let formDeck = $state<DeckSummary | null>(null);
	let historyOpen = $state(false);
	let historyDeck = $state<DeckSummary | null>(null);
	let membersOpen = $state(false);
	let membersDeck = $state<DeckSummary | null>(null);
	let deleteOpen = $state(false);
	let deleteDeck = $state<DeckSummary | null>(null);
	let deleting = $state(false);
	let deleteError = $state<string | null>(null);

	/** One chip row per level: level 0 = first segments, level i = children of folderPath[0..i]. */
	const folderRows = $derived.by(() => {
		const all = listing?.decks ?? [];
		const rows: { level: number; parent: string[]; options: string[] }[] = [];
		for (let level = 0; level <= folderPath.length; level++) {
			const parent = folderPath.slice(0, level);
			if (parent.length === 1 && parent[0] === '') break;
			const options = childFolders(all, parent);
			// Row 1 only when there is something to choose: several first segments, or one that has subfolders
			// (otherwise the deeper rows could never be reached). Deeper rows with at least one subfolder.
			const worthShowing = level === 0 ? options.length > 1 || (options.length === 1 && options[0] !== '' && childFolders(all, options).length > 0) : options.length > 0;
			if (!worthShowing) break;
			rows.push({ level, parent, options });
		}
		return rows;
	});
	const counts = $derived(accessCounts(listing?.decks ?? []));
	const visible = $derived(filterByAccess(listing?.decks ?? [], access).filter((d) => inFolder(d, folderPath)));
	const groups = $derived(groupDecks(visible, query));
	const liveByDeck = $derived(new Map(running.map((p) => [p.deckSlug, p])));

	async function load() {
		try {
			const [decks, pres] = await Promise.all([
				api<DeckListing>('/teacher/decks'),
				api<{ presentations: PresentationListItem[] }>('/teacher/presentations')
			]);
			listing = decks;
			running = pres.presentations;
			loadError = null;
		} catch (e) {
			loadError = errorText(e, t.decks.loadFailed);
		}
	}
	onMount(load);

	async function present(slug: string) {
		starting = slug;
		actionError = null;
		try {
			await presentDeck(slug);
		} catch (e) {
			actionError = errorText(e, t.decks.startFailed);
			starting = null;
		}
	}

	function openForm(mode: 'new' | 'rename' | 'folder', deck: DeckSummary | null = null) {
		formMode = mode;
		formDeck = deck;
		formOpen = true;
	}

	async function duplicate(deck: DeckSummary) {
		actionError = null;
		try {
			await api(`/teacher/decks/${encodeURIComponent(deck.slug)}/duplicate`, { method: 'POST', body: {} });
			await load();
		} catch (e) {
			actionError = errorText(e, t.decks.actionFailed);
		}
	}

	async function save(job: Promise<void>) {
		actionError = null;
		try {
			await job;
		} catch (e) {
			actionError = errorText(e, t.decks.downloadFailed);
		}
	}

	async function remove() {
		if (!deleteDeck) return;
		deleting = true;
		deleteError = null;
		try {
			await api(`/teacher/decks/${encodeURIComponent(deleteDeck.slug)}`, { method: 'DELETE' });
			deleteOpen = false;
			await load();
		} catch (e) {
			deleteError = errorText(e, t.decks.actionFailed);
		} finally {
			deleting = false;
		}
	}
</script>

<svelte:head><title>{t.common.pageTitle(t.decks.title)}</title></svelte:head>

<PageHeader title={t.decks.title} subtitle={t.decks.subtitle}>
	{#snippet actions()}
		<Button variant="secondary" onclick={() => save(downloadAllDecks())}>{t.decks.downloadAll}</Button>
		<Button onclick={() => openForm('new')}>
			{#snippet icon()}<Icon name="plus" size={18} />{/snippet}
			{t.decks.newDeck}
		</Button>
	{/snippet}
</PageHeader>

{#if actionError}<p class="t-body-m notice error" role="alert">{actionError}</p>{/if}
{#if loadError}<p class="t-body-m notice error" role="alert">{loadError}</p>{/if}

{#if listing}
	{#if listing.decks.length === 0}
		<div class="empty">
			<h2 class="t-h3">{t.decks.emptyTitle}</h2>
			<p class="t-body-m">{t.decks.emptyText}</p>
		</div>
	{:else}
		<div class="filters">
			<label class="search">
				<span class="sr">{t.decks.searchLabel}</span>
				<input type="search" bind:value={query} placeholder={t.decks.searchPlaceholder} />
			</label>
			{#if counts.owner < counts.all || counts.public > 0 || access !== 'all'}
				<div class="chips" role="group" aria-label={t.decks.access.filterLabel}>
					{#each DECK_FILTERS as f (f)}
						<button type="button" aria-pressed={access === f} onclick={() => (access = f)}>{t.decks.access[f]}</button>
					{/each}
				</div>
			{/if}
			{#each folderRows as row (row.level)}
				<div class="chips" role="group" aria-label={row.level === 0 ? t.decks.folderFilter : t.decks.folderFilterIn(row.parent.join(' › '))}>
					<button
						type="button"
						aria-pressed={folderPath.length === row.level}
						onclick={() => (folderPath = folderPath.slice(0, row.level))}>{t.decks.allFolders}</button
					>
					{#each row.options as f (f)}
						<button type="button" aria-pressed={folderPath[row.level] === f} onclick={() => (folderPath = [...folderPath.slice(0, row.level), f])}>
							{f === '' ? t.decks.topLevel : f}
						</button>
					{/each}
				</div>
			{/each}
		</div>

		{#each groups as group (group.label)}
			<section class="group">
				<h2 class="t-label-m group-title">
					<button type="button" aria-label={t.decks.openFolder(group.label)} onclick={() => (folderPath = group.folder === '' ? [''] : group.folder.split('/'))}>{group.label}</button>
				</h2>
				<ul class="decks">
					{#each group.decks as deck (deck.slug)}
						<DeckRow
							{deck}
							live={liveByDeck.get(deck.slug)}
							starting={starting === deck.slug}
							onpresent={() => present(deck.slug)}
							onduplicate={() => duplicate(deck)}
							onrename={() => openForm('rename', deck)}
							onfolder={() => openForm('folder', deck)}
							onhistory={() => {
								historyDeck = deck;
								historyOpen = true;
							}}
							onmembers={() => {
								membersDeck = deck;
								membersOpen = true;
							}}
							ondownload={(kind) => save(downloadDeck(deck.slug, kind))}
							ondelete={() => {
								deleteDeck = deck;
								deleteError = null;
								deleteOpen = true;
							}}
						/>
					{/each}
				</ul>
			</section>
		{:else}
			<p class="t-body-m muted">{query.trim() === '' && access !== 'all' ? t.decks.access.emptyFilter : t.decks.noMatch}</p>
		{/each}
	{/if}
	<p class="t-body-s footnote">{t.decks.footnote}</p>
{:else if !loadError}
	<p class="t-body-m muted">{t.common.loading}</p>
{/if}

<DeckFormDialog bind:open={formOpen} mode={formMode} deck={formDeck} defaultFolder={formMode === 'new' ? folderPath.join('/') : ''} ondone={load} />
<DeckHistoryDialog bind:open={historyOpen} deck={historyDeck ? (listing?.decks.find((d) => d.slug === historyDeck?.slug) ?? historyDeck) : null} ondone={load} />
<DeckMembersDialog bind:open={membersOpen} deck={membersDeck} ondone={load} />
<ConfirmDialog
	bind:open={deleteOpen}
	title={t.decks.deleteTitle}
	text={t.decks.deleteText(deleteDeck?.title ?? '')}
	confirm={t.decks.deleteConfirm}
	danger
	busy={deleting}
	error={deleteError}
	onconfirm={remove}
/>

<style>
	.muted,
	.footnote {
		color: var(--color-text-muted);
	}
	.notice {
		margin-bottom: var(--space-4);
		padding: var(--space-3) var(--space-4);
		border-radius: var(--radius-md);
		background: var(--color-bg-correct);
		color: var(--color-text-correct);
	}
	.notice.error {
		background: var(--color-bg-incorrect);
		color: var(--color-text-danger);
	}
	.filters {
		display: flex;
		flex-wrap: wrap;
		align-items: center;
		gap: var(--space-4);
		margin-bottom: var(--space-6);
	}
	.search input {
		width: 320px;
		max-width: 100%;
		height: 44px;
		padding: 0 var(--space-4);
		border: var(--border-width-default) solid var(--color-border-strong);
		border-radius: var(--radius-md);
		background: var(--color-bg-surface);
		font-size: 16px;
	}
	.search input:focus {
		outline: none;
		border-color: var(--color-border-selected);
	}
	.sr {
		position: absolute;
		width: 1px;
		height: 1px;
		overflow: hidden;
		clip-path: inset(50%);
	}
	.chips {
		display: flex;
		flex-wrap: wrap;
		gap: var(--space-2);
	}
	.chips button {
		padding: 6px 14px;
		border: var(--border-width-thin) solid var(--color-border-strong);
		border-radius: var(--radius-full);
		background: var(--color-bg-surface);
		font: 600 14px/18px var(--font-sans);
		cursor: pointer;
	}
	.chips button[aria-pressed='true'] {
		border-color: var(--color-border-selected);
		background: var(--color-bg-selected);
		color: var(--color-text-info);
	}
	.group + .group {
		margin-top: var(--space-6);
	}
	.group-title {
		margin-bottom: var(--space-3);
		color: var(--color-text-muted);
	}
	.group-title button {
		padding: 0;
		border: 0;
		background: none;
		color: inherit;
		font: inherit;
		letter-spacing: inherit;
		text-transform: inherit;
		cursor: pointer;
	}
	.group-title button:hover,
	.group-title button:focus-visible {
		color: var(--color-text-info);
		text-decoration: underline;
	}
	.decks {
		display: flex;
		flex-direction: column;
		gap: var(--space-3);
		margin: 0;
		padding: 0;
		list-style: none;
	}
	.footnote {
		max-width: 520px;
		margin-top: var(--space-6);
	}
	.empty {
		display: flex;
		flex-direction: column;
		gap: var(--space-2);
		padding: var(--space-10) var(--space-6);
		border: var(--border-width-thin) dashed var(--color-border-strong);
		border-radius: var(--radius-lg);
		background: var(--color-bg-surface);
		text-align: center;
	}
	.empty p {
		color: var(--color-text-muted);
	}
</style>
