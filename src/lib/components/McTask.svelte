<script lang="ts">
	import Button from './Button.svelte';

	interface Props {
		question: string;
		options: string[];
		answered: boolean;
		onsubmit: (choice: number) => Promise<void>;
	}
	let { question, options, answered, onsubmit }: Props = $props();

	let choice = $state<number | null>(null);
	let sending = $state(false);
	let error = $state<string | null>(null);

	async function submit(e: SubmitEvent) {
		e.preventDefault();
		if (choice === null) return;
		sending = true;
		error = null;
		try {
			await onsubmit(choice);
		} catch (err) {
			error = err instanceof Error ? err.message : 'Something went wrong.';
		} finally {
			sending = false;
		}
	}
</script>

<form onsubmit={submit} novalidate>
	<p class="question">{question}</p>
	<div class="options" role="radiogroup" aria-label="Answer options">
		{#each options as option, i}
			<button
				type="button"
				class="option"
				class:selected={choice === i}
				role="radio"
				aria-checked={choice === i}
				onclick={() => (choice = i)}
			>
				<span class="marker" aria-hidden="true">{String.fromCharCode(65 + i)}</span>
				<span>{option}</span>
			</button>
		{/each}
	</div>
	{#if error}<p class="error" role="alert">{error}</p>{/if}
	<Button type="submit" block loading={sending} disabled={choice === null}>
		{answered ? 'Update answer' : 'Submit answer'}
	</Button>
	{#if answered}
		<p class="received" role="status">✓ Answer received — you can change it until your teacher closes the task.</p>
	{/if}
</form>

<style>
	form {
		display: flex;
		flex-direction: column;
		gap: 16px;
	}
	.question {
		font-size: 16px;
		font-weight: 600;
	}
	.options {
		display: flex;
		flex-direction: column;
		gap: 8px;
	}
	.option {
		display: flex;
		align-items: center;
		gap: 12px;
		padding: 12px 14px;
		border: var(--border-width-default) solid var(--color-border-strong);
		border-radius: var(--radius-md);
		background: var(--color-bg-surface);
		text-align: left;
		font-size: 15px;
		cursor: pointer;
	}
	.option.selected {
		border-color: var(--color-bg-primary);
		background: var(--color-bg-selected);
	}
	.marker {
		display: grid;
		place-items: center;
		width: 26px;
		height: 26px;
		border-radius: 50%;
		background: var(--color-bg-subtle);
		color: var(--color-text-muted);
		font-size: 12px;
		font-weight: 700;
		flex-shrink: 0;
	}
	.option.selected .marker {
		background: var(--color-bg-primary);
		color: var(--color-text-inverse);
	}
	.error {
		color: var(--color-text-danger);
		font-size: 13px;
	}
	.received {
		color: var(--color-text-correct);
		font-size: 13px;
	}
</style>
