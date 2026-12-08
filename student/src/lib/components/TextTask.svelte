<script lang="ts">
	import { t } from '#lib/i18n/index.svelte.js';
	import Icon from './Icon.svelte';

	interface Props {
		value: string;
		onchange?: (answer: string) => void;
		readonly?: boolean;
		/** Accepted answers, only once revealed. */
		accepted?: string[];
		correct?: boolean;
		/** Label in front of the answers; default "Accepted". */
		acceptedLabel?: string;
	}
	let { value, onchange, readonly = false, accepted, correct, acceptedLabel }: Props = $props();

	const uid = $props.id();
</script>

<div class="task">
	<label for="{uid}-input">{t.exercise.yourAnswer}</label>
	<input
		id="{uid}-input"
		class:good={correct === true}
		class:bad={correct === false}
		{readonly}
		{value}
		placeholder={readonly ? undefined : t.exercise.textPlaceholder}
		autocomplete="off"
		oninput={(e) => onchange?.(e.currentTarget.value)}
	/>
	{#if accepted}
		<p class="accepted">
			<Icon name="check" size={16} />
			<span>{acceptedLabel ?? t.exercise.accepted}: <strong>{accepted.join(', ')}</strong></span>
		</p>
	{/if}
</div>

<style>
	.task {
		display: flex;
		flex-direction: column;
		gap: 6px;
	}
	label {
		font: 700 14px/18px var(--font-sans);
	}
	input {
		height: 52px;
		padding: 0 var(--space-4);
		border: var(--border-width-default) solid var(--color-border-strong);
		border-radius: var(--radius-md);
		background: var(--color-bg-surface);
		font: 400 17px/24px var(--font-mono);
	}
	input:focus {
		outline: none;
		border: var(--border-width-strong) solid var(--color-border-selected);
	}
	input[readonly] {
		background: var(--color-bg-subtle);
	}
	input.good {
		border-color: var(--color-border-correct);
		background: var(--color-bg-correct);
	}
	input.bad {
		border-color: var(--color-border-incorrect);
		background: var(--color-bg-incorrect);
	}
	.accepted {
		display: flex;
		align-items: center;
		gap: var(--space-2);
		color: var(--color-text-correct);
		font: 400 14px/20px var(--font-sans);
	}
</style>
