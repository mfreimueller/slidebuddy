<script lang="ts">
	import { untrack } from 'svelte';
	import { dndzone } from 'svelte-dnd-action';
	import Button from './Button.svelte';
	import Icon from './Icon.svelte';
	import { t } from '#lib/i18n/index.svelte.js';
	import type { PublicLine } from '#lib/types.js';

	interface Props {
		lines: PublicLine[];
		/** Line ids in the student's order; null = never answered (initial shuffled order). */
		value: string[] | null;
		onchange?: (order: string[]) => void;
		readonly?: boolean;
		/** Line ids in solution order, only once revealed. */
		solutionOrder?: string[];
	}
	let { lines, value, onchange, readonly = false, solutionOrder }: Props = $props();

	const byId = $derived(new Map(lines.map((l) => [l.id, l])));

	function initial(): PublicLine[] {
		if (value) {
			const known = value.map((id) => byId.get(id)).filter((l): l is PublicLine => !!l);
			const rest = lines.filter((l) => !value.includes(l.id));
			return [...known, ...rest].map((l) => ({ ...l }));
		}
		return lines.map((l) => ({ ...l }));
	}

	// Copy once: later polls must never reset the order the student is building. The parent
	// remounts the component (keyed) when the slide's server state changes in a way that matters.
	let items = $state<PublicLine[]>(untrack(initial));

	function handleSort(e: CustomEvent<{ items: PublicLine[] }>) {
		items = e.detail.items;
	}
	function finalize(e: CustomEvent<{ items: PublicLine[] }>) {
		items = e.detail.items;
		onchange?.(items.map((l) => l.id));
	}

	const solutionLines = $derived(solutionOrder?.map((id) => byId.get(id)).filter((l): l is PublicLine => !!l));
	const rightSlots = $derived.by(() => {
		if (!solutionLines) return 0;
		return solutionLines.filter((want, i) => {
			const got = items[i];
			return got && got.code === want.code && got.indent === want.indent;
		}).length;
	});
</script>

{#snippet line(item: PublicLine, draggable: boolean)}
	<div class="line" class:static={!draggable} style:padding-left="{16 + item.indent * 22}px">
		<span class="grip" aria-hidden="true"><Icon name="grip" size={18} /></span>
		<code>{item.code}</code>
	</div>
{/snippet}

{#if readonly}
	<div class="lines">
		{#each items as item (item.id)}{@render line(item, false)}{/each}
	</div>
	{#if solutionLines}
		<p class="note">
			{t.exercise.linesInPlace(rightSlots, solutionLines.length)}
		</p>
		<div class="lines solution">
			{#each solutionLines as item (item.id)}{@render line(item, false)}{/each}
		</div>
	{/if}
{:else}
	<div
		class="lines"
		use:dndzone={{ items, flipDurationMs: 150, dropTargetStyle: { outline: '2px dashed var(--color-bg-primary)' } }}
		onconsider={handleSort}
		onfinalize={finalize}
	>
		{#each items as item (item.id)}{@render line(item, true)}{/each}
	</div>
	{#if value === null}
		<div class="keep">
			<Button variant="ghost" onclick={() => onchange?.(items.map((l) => l.id))}>{t.exercise.useOrder}</Button>
			<span class="note">{t.exercise.dragHint}</span>
		</div>
	{/if}
{/if}

<style>
	.lines {
		display: flex;
		flex-direction: column;
		gap: var(--space-3);
	}
	.line {
		display: flex;
		align-items: center;
		gap: var(--space-3);
		min-height: 52px;
		padding: var(--space-3) var(--space-4);
		border: var(--border-width-default) solid var(--color-border-strong);
		border-radius: var(--radius-md);
		background: var(--color-bg-surface);
		cursor: grab;
		touch-action: none;
	}
	.line.static {
		cursor: default;
	}
	.solution .line {
		border-color: var(--color-border-correct);
		background: var(--color-bg-correct);
	}
	.grip {
		display: grid;
		color: var(--color-text-subtle);
	}
	code {
		font: 400 16px/24px var(--font-mono);
		white-space: pre-wrap;
		overflow-wrap: anywhere;
	}
	.keep {
		display: flex;
		align-items: center;
		flex-wrap: wrap;
		gap: var(--space-3);
		margin-top: var(--space-3);
	}
	.note {
		color: var(--color-text-muted);
		font: 400 14px/20px var(--font-sans);
	}
</style>
