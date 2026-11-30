<script lang="ts">
	import { mcTwoColumns } from '#lib/exercise.js';
	import { t } from '#lib/i18n/index.svelte.js';
	import Icon from './Icon.svelte';

	// Reports the chosen option upward; the exercise slide submits all answers together.
	interface Props {
		options: string[];
		value: number | null;
		onchange?: (choice: number) => void;
		/** No more changes (closed, passed or revealed). */
		readonly?: boolean;
		/** Only once the teacher revealed the answers. */
		correctIndex?: number;
	}
	let { options, value, onchange, readonly = false, correctIndex }: Props = $props();
	const revealed = $derived(correctIndex !== undefined);
	// Short single-line options sit in two columns on wide screens.
	const twoCols = $derived(mcTwoColumns(options));
</script>

<div class="options" class:two={twoCols} role="radiogroup" aria-label={t.exercise.answerOptions}>
	{#each options as option, i (i)}
		{@const isCorrect = revealed && i === correctIndex}
		{@const isWrongPick = revealed && value === i && i !== correctIndex}
		<button
			type="button"
			class="option"
			class:selected={value === i && !revealed}
			class:correct={isCorrect}
			class:wrong={isWrongPick}
			class:dim={revealed && !isCorrect && !isWrongPick}
			role="radio"
			aria-checked={value === i}
			disabled={readonly}
			onclick={() => onchange?.(i)}
		>
			<span class="marker" aria-hidden="true">{String.fromCharCode(65 + i)}</span>
			<span class="text">{option}</span>
			{#if isCorrect}
				<span class="mark good"><Icon name="check" size={22} label={t.exercise.correctAnswer} /></span>
			{:else if isWrongPick}
				<span class="mark bad"><Icon name="x" size={22} label={t.exercise.wrongAnswer} /></span>
			{/if}
		</button>
	{/each}
</div>

<style>
	.options {
		display: flex;
		flex-direction: column;
		gap: var(--space-2);
	}
	.option {
		display: flex;
		align-items: center;
		gap: var(--space-3);
		width: 100%;
		min-height: 52px;
		padding: var(--space-2) var(--space-4);
		border: var(--border-width-default) solid var(--color-border-strong);
		border-radius: var(--radius-lg);
		background: var(--color-bg-surface);
		text-align: left;
		cursor: pointer;
	}
	.option:disabled {
		cursor: default;
	}
	.text {
		flex: 1;
		min-width: 0;
		font: 400 16px/24px var(--font-mono);
		overflow-wrap: anywhere; /* option labels wrap, never truncate */
	}
	.marker {
		display: grid;
		place-items: center;
		width: 36px;
		height: 36px;
		flex-shrink: 0;
		border-radius: var(--radius-sm);
		background: var(--color-bg-subtle);
		color: var(--color-text-secondary);
		font: 700 16px/20px var(--font-sans);
	}
	.option.selected {
		border: var(--border-width-strong) solid var(--color-border-selected);
		background: var(--color-bg-selected);
	}
	.option.selected .marker {
		background: var(--color-bg-primary);
		color: var(--color-text-inverse);
	}
	.option.correct {
		border: var(--border-width-strong) solid var(--color-border-correct);
		background: var(--color-bg-correct);
	}
	.option.correct .marker {
		background: var(--color-bg-correct-strong);
		color: var(--color-text-inverse);
	}
	.option.wrong {
		border: var(--border-width-strong) solid var(--color-border-incorrect);
		background: var(--color-bg-incorrect);
	}
	.option.wrong .marker {
		background: var(--color-bg-incorrect-strong);
		color: var(--color-text-inverse);
	}
	.option.dim {
		background: var(--color-bg-subtle);
		border-color: var(--color-border-default);
		color: var(--color-text-muted);
	}
	.option:focus-visible {
		outline: 2px solid var(--color-border-selected);
		outline-offset: 2px;
	}
	.mark {
		display: grid;
	}
	@media (min-width: 900px) {
		.options.two {
			display: grid;
			grid-template-columns: repeat(2, minmax(0, 1fr));
		}
	}
	.good {
		color: var(--color-text-correct);
	}
	.bad {
		color: var(--color-text-incorrect);
	}
</style>
