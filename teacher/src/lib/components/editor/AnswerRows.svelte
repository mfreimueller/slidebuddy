<script lang="ts">
	import { tick } from 'svelte';
	import Icon from '../Icon.svelte';
	import { t } from '#lib/i18n/index.svelte.js';

	interface Props {
		label: string;
		rows: string[];
		onchange: (rows: string[], correct?: number) => void;
		/** Choice mode: index of the correct row; omit for a plain list. */
		correct?: number;
		min: number;
		max: number;
		rowLabel: (n: number) => string;
		removeLabel: (n: number) => string;
		markLabel?: (n: number) => string;
		addLabel: string;
		hint?: string;
		mono?: boolean;
	}
	let { label, rows, onchange, correct, min, max, rowLabel, removeLabel, markLabel, addLabel, hint, mono = false }: Props = $props();

	const uid = $props.id();
	const choice = $derived(correct !== undefined);
	let inputs: (HTMLInputElement | null)[] = $state([]);

	const setText = (i: number, text: string) => onchange(rows.map((r, k) => (k === i ? text : r)));

	async function add() {
		onchange([...rows, '']);
		await tick();
		inputs[rows.length]?.focus();
	}

	function remove(i: number) {
		let next = correct;
		if (next !== undefined) {
			if (i < next) next -= 1;
			next = Math.max(0, Math.min(next, rows.length - 2));
		}
		onchange(
			rows.filter((_, k) => k !== i),
			next
		);
	}
</script>

<div class="rows">
	<span class="title" id="{uid}-t">{label}</span>
	<div role={choice ? 'radiogroup' : 'group'} aria-labelledby="{uid}-t" class="list">
		{#each rows as row, i (i)}
			<div class="row" class:correct={choice && correct === i}>
				{#if choice}
					<input
						type="radio"
						class="radio"
						name="{uid}-correct"
						checked={correct === i}
						aria-label={markLabel?.(i + 1)}
						onchange={() => onchange(rows, i)}
					/>
				{/if}
				<input
					bind:this={inputs[i]}
					class="text"
					class:mono
					value={row}
					aria-label={rowLabel(i + 1)}
					oninput={(e) => setText(i, e.currentTarget.value)}
				/>
				{#if choice && correct === i}<span class="badge" aria-hidden="true">{t.editor.exercise.correct}</span>{/if}
				<button type="button" class="icon" disabled={rows.length <= min} aria-label={removeLabel(i + 1)} title={removeLabel(i + 1)} onclick={() => remove(i)}>
					<Icon name="x" size={18} />
				</button>
			</div>
		{/each}
	</div>
	{#if hint}<p class="hint">{hint}</p>{/if}
	<button type="button" class="add" disabled={rows.length >= max} onclick={add}>
		{addLabel}
		<Icon name="plus" size={16} />
	</button>
</div>

<style>
	.rows,
	.list {
		display: flex;
		flex-direction: column;
		gap: var(--space-2);
	}
	.title {
		font: 700 14px/18px var(--font-sans);
	}
	.row {
		display: flex;
		align-items: center;
		gap: var(--space-2);
		padding: 2px 4px 2px var(--space-2);
		border: var(--border-width-default) solid transparent;
		border-radius: var(--radius-md);
	}
	.row.correct {
		border-color: var(--color-border-correct);
		background: var(--color-bg-correct);
	}
	.radio {
		flex: none;
		width: 20px;
		height: 20px;
		margin: 0;
		accent-color: var(--color-text-correct);
	}
	.text {
		flex: 1;
		min-width: 0;
		height: 44px;
		padding: 0 var(--space-4);
		border: var(--border-width-default) solid var(--color-border-strong);
		border-radius: var(--radius-md);
		background: var(--color-bg-surface);
		font-size: 16px;
	}
	.text.mono {
		font-family: var(--font-mono);
	}
	.text:focus {
		outline: none;
		border-color: var(--color-border-selected);
	}
	.badge {
		color: var(--color-text-correct);
		font: 700 13px/18px var(--font-sans);
	}
	.icon {
		display: grid;
		place-items: center;
		width: 32px;
		height: 36px;
		padding: 0;
		border: 0;
		border-radius: var(--radius-sm);
		background: none;
		color: var(--color-text-muted);
		cursor: pointer;
	}
	.icon:hover:not(:disabled) {
		background: var(--color-bg-subtle);
		color: var(--color-text-primary);
	}
	.icon:disabled {
		opacity: 0.3;
		cursor: default;
	}
	.hint {
		color: var(--color-text-muted);
		font: 400 13px/18px var(--font-sans);
	}
	.add {
		display: inline-flex;
		align-items: center;
		gap: 6px;
		align-self: flex-start;
		padding: 8px 10px;
		border: 0;
		border-radius: var(--radius-sm);
		background: none;
		color: var(--color-text-action);
		font: 700 15px/20px var(--font-sans);
		cursor: pointer;
	}
	.add:hover:not(:disabled) {
		background: var(--color-bg-selected);
	}
	.add:disabled {
		color: var(--color-text-subtle);
		cursor: default;
	}
</style>
