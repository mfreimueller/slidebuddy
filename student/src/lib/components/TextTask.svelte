<script lang="ts">
	import Button from './Button.svelte';
	import TextField from './TextField.svelte';

	interface Props {
		prompt: string;
		answered: boolean;
		onsubmit: (answer: string) => Promise<void>;
	}
	let { prompt, answered, onsubmit }: Props = $props();

	let answer = $state('');
	let sending = $state(false);
	let error = $state<string | null>(null);

	async function submit(e: SubmitEvent) {
		e.preventDefault();
		if (answer.trim() === '') return;
		sending = true;
		error = null;
		try {
			await onsubmit(answer.trim());
		} catch (err) {
			error = err instanceof Error ? err.message : 'Something went wrong.';
		} finally {
			sending = false;
		}
	}
</script>

<form onsubmit={submit} novalidate>
	<p class="prompt">{prompt}</p>
	<TextField label="Your answer" bind:value={answer} placeholder="Type a term or short phrase" {error} required />
	<Button type="submit" block loading={sending} disabled={answer.trim() === ''}>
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
	.prompt {
		font-size: 16px;
		font-weight: 600;
	}
	.received {
		color: var(--color-text-correct);
		font-size: 13px;
	}
</style>
