<script lang="ts">
	import type { Snippet } from 'svelte';
	import { t } from '#lib/i18n/index.svelte.js';
	import { accessCounts, DECK_FILTERS, type DeckFilter } from '#lib/deckAccess.js';
	import { folderRows } from '#lib/decks.js';
	import type { DeckSummary } from '#lib/types.js';

	interface Props {
		/** The decks the chips are computed over (counts and folders). */
		decks: DeckSummary[];
		access: DeckFilter;
		folderPath: string[];
		/** Extra content after the chips, e.g. the folder actions button. */
		children?: Snippet;
	}
	let { decks, access = $bindable(), folderPath = $bindable(), children }: Props = $props();

	const counts = $derived(accessCounts(decks));
	const rows = $derived(folderRows(decks, folderPath));
</script>

{#if counts.owner < counts.all || counts.public > 0 || access !== 'all'}
	<div class="chips" role="group" aria-label={t.decks.access.filterLabel}>
		{#each DECK_FILTERS as f (f)}
			<button type="button" aria-pressed={access === f} onclick={() => (access = f)}>{t.decks.access[f]}</button>
		{/each}
	</div>
{/if}
{#each rows as row (row.level)}
	<div class="chips" role="group" aria-label={row.level === 0 ? t.decks.folderFilter : t.decks.folderFilterIn(row.parent.join(' › '))}>
		<button type="button" aria-pressed={folderPath.length === row.level} onclick={() => (folderPath = folderPath.slice(0, row.level))}>{t.decks.allFolders}</button>
		{#each row.options as f (f)}
			<button type="button" aria-pressed={folderPath[row.level] === f} onclick={() => (folderPath = [...folderPath.slice(0, row.level), f])}>
				{f === '' ? t.decks.topLevel : f}
			</button>
		{/each}
	</div>
{/each}
{@render children?.()}

<style>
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
</style>
