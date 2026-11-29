<script lang="ts">
	import FormatToolbar from './FormatToolbar.svelte';

	interface Props {
		label: string;
		value: string;
		oninput: (value: string) => void;
		multiline?: boolean;
		rows?: number;
		hint?: string;
		placeholder?: string;
		optional?: boolean;
	}
	let { label, value, oninput, multiline = false, rows = 2, hint, placeholder }: Props = $props();

	let el = $state<HTMLInputElement | HTMLTextAreaElement>();
	const uid = $props.id();
</script>

<div class="field">
	<div class="head">
		<label for="{uid}-f">{label}</label>
		<FormatToolbar target={() => el} />
	</div>
	{#if multiline}
		<textarea
			id="{uid}-f"
			bind:this={el}
			{rows}
			{placeholder}
			{value}
			aria-describedby={hint ? `${uid}-h` : undefined}
			oninput={(e) => oninput(e.currentTarget.value)}
		></textarea>
	{:else}
		<input
			id="{uid}-f"
			bind:this={el}
			{placeholder}
			{value}
			aria-describedby={hint ? `${uid}-h` : undefined}
			oninput={(e) => oninput(e.currentTarget.value)}
		/>
	{/if}
	{#if hint}<p class="hint" id="{uid}-h">{hint}</p>{/if}
</div>

<style>
	.field {
		display: flex;
		flex-direction: column;
		gap: 6px;
	}
	.head {
		display: flex;
		align-items: center;
		justify-content: space-between;
		gap: var(--space-2);
	}
	label {
		font: 700 14px/18px var(--font-sans);
	}
	input,
	textarea {
		padding: 11px var(--space-4);
		border: var(--border-width-default) solid var(--color-border-strong);
		border-radius: var(--radius-md);
		background: var(--color-bg-surface);
		font-size: 16px;
	}
	textarea {
		resize: vertical;
	}
	input:focus,
	textarea:focus {
		outline: none;
		border-color: var(--color-border-selected);
	}
	.hint {
		color: var(--color-text-muted);
		font: 400 13px/18px var(--font-sans);
	}
</style>
