<script lang="ts">
	interface Props {
		label: string;
		value: string;
		rows?: number;
		placeholder?: string;
		hint?: string;
		mono?: boolean;
	}
	let { label, value = $bindable(), rows = 3, placeholder, hint, mono = false }: Props = $props();
	const uid = $props.id();
</script>

<div class="field">
	<label for="{uid}-input">{label}</label>
	<textarea id="{uid}-input" class:mono {rows} {placeholder} bind:value aria-describedby={hint ? `${uid}-hint` : undefined}></textarea>
	{#if hint}<p class="hint" id="{uid}-hint">{hint}</p>{/if}
</div>

<style>
	.field {
		display: flex;
		flex-direction: column;
		gap: 6px;
	}
	label {
		font-size: 13px;
		font-weight: 500;
	}
	textarea {
		padding: 10px 12px;
		border: 1px solid var(--color-border-strong);
		border-radius: var(--radius-sm);
		background: var(--color-bg-surface);
		font: inherit;
		resize: vertical;
	}
	textarea.mono {
		font-family: var(--font-mono);
		font-size: 13px;
	}
	.hint {
		color: var(--color-text-muted);
		font-size: 13px;
	}
</style>
