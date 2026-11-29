<script lang="ts">
	import { t } from '#lib/i18n/index.svelte.js';
	import Icon from './Icon.svelte';

	interface Props {
		input: 'text' | 'none';
		text?: string;
		done?: boolean;
		placeholder?: string;
		readonly?: boolean;
		onchange?: (value: { text?: string; done?: true }) => void;
	}
	let { input, text = '', done = false, placeholder, readonly = false, onchange }: Props = $props();

	const MAX = 2000;
	const COUNTER_FROM = 1800;
	const uid = $props.id();
</script>

{#if input === 'text'}
	<div class="task">
		<label for="{uid}-input">{t.exercise.yourAnswer}</label>
		<textarea
			id="{uid}-input"
			rows="6"
			maxlength={MAX}
			{readonly}
			value={text}
			placeholder={readonly ? undefined : (placeholder ?? t.exercise.openPlaceholder)}
			oninput={(e) => onchange?.({ text: e.currentTarget.value })}
		></textarea>
		{#if !readonly && text.length >= COUNTER_FROM}
			<p class="counter" class:limit={text.length >= MAX} aria-live="polite">{t.exercise.counter(text.length, MAX)}</p>
		{/if}
	</div>
{:else if readonly}
	<p class="doneRead">
		{#if done}
			<Icon name="check" size={16} /><span>{t.exercise.markedDone}</span>
		{:else}
			<span class="muted">{t.exercise.notMarkedDone}</span>
		{/if}
	</p>
{:else}
	<button type="button" class="toggle" class:on={done} aria-pressed={done} onclick={() => onchange?.(done ? {} : { done: true })}>
		{done ? t.exercise.doneOn : t.exercise.done}
	</button>
{/if}

<style>
	.task {
		display: flex;
		flex-direction: column;
		gap: 6px;
	}
	label {
		font: 700 14px/18px var(--font-sans);
	}
	textarea {
		padding: var(--space-3) var(--space-4);
		border: var(--border-width-default) solid var(--color-border-strong);
		border-radius: var(--radius-md);
		background: var(--color-bg-surface);
		font: 400 16px/24px var(--font-sans);
		white-space: pre-wrap;
		resize: vertical;
	}
	textarea:focus {
		outline: none;
		border: var(--border-width-strong) solid var(--color-border-selected);
	}
	textarea[readonly] {
		background: var(--color-bg-subtle);
	}
	.counter {
		margin: 0;
		align-self: flex-end;
		color: var(--color-text-muted);
		font: 400 13px/16px var(--font-sans);
	}
	.counter.limit {
		color: var(--color-text-danger);
	}
	.toggle {
		min-height: 52px;
		padding: 0 var(--space-5);
		border: var(--border-width-default) solid var(--color-border-strong);
		border-radius: var(--radius-md);
		background: var(--color-bg-surface);
		font: 700 16px/24px var(--font-sans);
		cursor: pointer;
	}
	.toggle.on {
		border: var(--border-width-strong) solid var(--color-border-selected);
		background: var(--color-bg-subtle);
	}
	.toggle:focus-visible {
		outline: 2px solid var(--color-border-selected);
		outline-offset: 2px;
	}
	.doneRead {
		display: flex;
		align-items: center;
		gap: var(--space-2);
		margin: 0;
		font: 600 15px/22px var(--font-sans);
	}
	.muted {
		color: var(--color-text-muted);
		font-weight: 400;
	}
</style>
