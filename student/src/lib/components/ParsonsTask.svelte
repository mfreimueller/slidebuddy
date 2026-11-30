<script lang="ts">
	import { untrack } from 'svelte';
	import { dndzone } from 'svelte-dnd-action';
	import Button from './Button.svelte';
	import Icon from './Icon.svelte';
	import { parsonsLineStates, type ParsonsLineState } from '#lib/exercise.js';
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
	// The graded answer, not `items`: those may hold a later draft that was never submitted.
	const ownLines = $derived((value ?? []).map((id) => byId.get(id)).filter((l): l is PublicLine => !!l));
	const states = $derived(solutionLines ? parsonsLineStates(ownLines, solutionLines) : []);
	const rightSlots = $derived(states.filter((s) => s === 'right').length);
	// Revealed without an own answer: only the solution, no toggle.
	const hasOwn = $derived(value !== null);

	const uid = $props.id();
	let view = $state<'own' | 'solution'>('own');
	const views = ['own', 'solution'] as const;
	function onTabKey(e: KeyboardEvent) {
		const i = views.indexOf(view);
		let next = i;
		if (e.key === 'ArrowRight' || e.key === 'ArrowDown') next = (i + 1) % views.length;
		else if (e.key === 'ArrowLeft' || e.key === 'ArrowUp') next = (i + views.length - 1) % views.length;
		else if (e.key === 'Home') next = 0;
		else if (e.key === 'End') next = views.length - 1;
		else return;
		// The arrow keys belong to the toggle here; they must not also change the slide.
		e.preventDefault();
		e.stopPropagation();
		view = views[next]!;
		document.getElementById(`${uid}-tab-${view}`)?.focus();
	}
</script>

{#snippet line(item: PublicLine, draggable: boolean)}
	<div class="line" class:static={!draggable} style:padding-left="{16 + item.indent * 22}px">
		<span class="grip" aria-hidden="true"><Icon name="grip" size={18} /></span>
		<code>{item.code}</code>
	</div>
{/snippet}

{#snippet reveal(item: PublicLine, state: ParsonsLineState | null)}
	<div class="rline" class:ok={state === 'right'} class:off={state === 'wrong'} class:extra={state === 'extra'} style:padding-left="{12 + item.indent * 22}px">
		<code>{item.code}</code>
		{#if state === 'right'}
			<span class="res good"><Icon name="check" size={18} label={t.exercise.lineRight} /></span>
		{:else if state === 'wrong'}
			<span class="res bad"><Icon name="x" size={18} label={t.exercise.lineWrong} /></span>
		{:else if state === 'extra'}
			<span class="res unused">{t.exercise.lineExtra}</span>
		{/if}
	</div>
{/snippet}

{#if readonly && solutionLines}
	{#if hasOwn}
		<p class="note">{t.exercise.linesInPlace(rightSlots, solutionLines.length)}</p>
		<div class="toggle" role="tablist" aria-label={t.exercise.solutionView} tabindex="-1" onkeydown={onTabKey}>
			{#each views as v (v)}
				<button
					type="button"
					role="tab"
					id="{uid}-tab-{v}"
					class="seg"
					class:on={view === v}
					aria-selected={view === v}
					aria-controls="{uid}-panel-{v}"
					tabindex={view === v ? 0 : -1}
					onclick={() => (view = v)}
				>
					{v === 'own' ? t.exercise.yourSolution : t.exercise.correctSolution}
				</button>
			{/each}
		</div>
	{/if}
	<div class="compare" class:single={!hasOwn}>
		{#if hasOwn}
			<div class="col" class:hide={view !== 'own'} role="tabpanel" id="{uid}-panel-own" aria-labelledby="{uid}-tab-own">
				<h4 class="colhead t-label-m">{t.exercise.yourSolution}</h4>
				<div class="rlines">
					{#each ownLines as item, i (item.id)}{@render reveal(item, states[i] ?? null)}{/each}
				</div>
			</div>
		{/if}
		<div
			class="col"
			class:hide={hasOwn && view !== 'solution'}
			role={hasOwn ? 'tabpanel' : undefined}
			id="{uid}-panel-solution"
			aria-labelledby={hasOwn ? `${uid}-tab-solution` : undefined}
		>
			{#if hasOwn}<h4 class="colhead t-label-m">{t.exercise.correctSolution}</h4>{/if}
			<div class="rlines">
				{#each solutionLines as item (item.id)}{@render reveal(item, null)}{/each}
			</div>
		</div>
	</div>
{:else if readonly}
	<div class="lines">
		{#each items as item (item.id)}{@render line(item, false)}{/each}
	</div>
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
	.compare {
		display: grid;
		grid-template-columns: minmax(0, 1fr);
		gap: var(--space-4);
		margin-top: var(--space-3);
	}
	.col.hide {
		display: none;
	}
	.colhead {
		display: none;
		margin: 0 0 var(--space-2);
		color: var(--color-text-secondary);
	}
	.rlines {
		display: flex;
		flex-direction: column;
		gap: 6px;
	}
	.rline {
		display: flex;
		align-items: center;
		justify-content: space-between;
		gap: var(--space-3);
		min-height: 36px;
		padding: 4px var(--space-3) 4px 12px;
		border: var(--border-width-default) solid var(--color-border-strong);
		border-radius: var(--radius-sm);
		background: var(--color-bg-surface);
	}
	.rline.ok {
		border-color: var(--color-border-correct);
		background: var(--color-bg-correct);
	}
	.rline.off {
		border-color: var(--color-border-incorrect);
		background: var(--color-bg-incorrect);
	}
	.rline.extra {
		border-color: var(--color-border-default);
		background: var(--color-bg-subtle);
	}
	.res.unused {
		color: var(--color-text-muted);
		font: 400 13px/18px var(--font-sans);
	}
	.res {
		display: grid;
		flex-shrink: 0;
	}
	.res.good {
		color: var(--color-text-correct);
	}
	.res.bad {
		color: var(--color-text-incorrect);
	}
	.toggle {
		display: flex;
		gap: 4px;
		margin-top: var(--space-3);
		padding: 4px;
		border-radius: var(--radius-md);
		background: var(--color-bg-subtle);
	}
	.seg {
		flex: 1;
		min-height: 44px;
		padding: 0 var(--space-3);
		border: 0;
		border-radius: var(--radius-sm);
		background: transparent;
		color: var(--color-text-secondary);
		font: 700 15px/20px var(--font-sans);
		cursor: pointer;
	}
	.seg.on {
		background: var(--color-bg-surface);
		color: var(--color-text-primary);
		box-shadow: 0 0 0 var(--border-width-default) var(--color-border-strong);
	}
	.seg:focus-visible {
		outline: 2px solid var(--color-border-selected);
		outline-offset: 2px;
	}
	@media (min-width: 900px) {
		.toggle {
			display: none;
		}
		.compare {
			grid-template-columns: repeat(2, minmax(0, 1fr));
			gap: var(--space-6);
		}
		.compare.single {
			grid-template-columns: minmax(0, 1fr);
		}
		.col.hide {
			display: block;
		}
		.colhead {
			display: block;
		}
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
