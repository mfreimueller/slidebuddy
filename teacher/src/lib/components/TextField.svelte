<script lang="ts">
	interface Props {
		label: string;
		value: string;
		type?: 'text' | 'email' | 'password' | 'number' | 'datetime-local';
		min?: number;
		max?: number;
		placeholder?: string;
		autocomplete?: 'email' | 'username' | 'current-password' | 'off';
		error?: string | null;
		hint?: string;
		required?: boolean;
		mono?: boolean;
	}
	let {
		label,
		value = $bindable(),
		type = 'text',
		min,
		max,
		placeholder,
		autocomplete = 'off',
		error = null,
		hint,
		required = false,
		mono = false
	}: Props = $props();

	const uid = $props.id();
</script>

<div class="field">
	<label for="{uid}-input">{label}</label>
	<input
		id="{uid}-input"
		class:mono
		{type}
		{min}
		{max}
		{placeholder}
		{autocomplete}
		{required}
		bind:value
		aria-invalid={error ? 'true' : undefined}
		aria-describedby={error ? `${uid}-error` : hint ? `${uid}-hint` : undefined}
	/>
	{#if error}
		<p class="error" id="{uid}-error" role="alert">{error}</p>
	{:else if hint}
		<p class="hint" id="{uid}-hint">{hint}</p>
	{/if}
</div>

<style>
	.field {
		display: flex;
		flex-direction: column;
		gap: 6px;
	}
	label {
		font: 700 14px/18px var(--font-sans);
		color: var(--color-text-primary);
	}
	input {
		height: 48px;
		padding: 0 var(--space-4);
		border: var(--border-width-default) solid var(--color-border-strong);
		border-radius: var(--radius-md);
		background: var(--color-bg-surface);
		font-size: 16px; /* >=16px keeps iOS from zooming into the field */
	}
	input:focus {
		outline: none;
		border: var(--border-width-strong) solid var(--color-border-selected);
		padding: 0 calc(var(--space-4) - 0.5px);
	}
	input.mono {
		font-family: var(--font-mono);
		letter-spacing: 0.15em;
		text-transform: uppercase;
	}
	input::placeholder {
		color: var(--color-text-subtle);
	}
	input[aria-invalid='true'] {
		border-color: var(--color-border-incorrect);
	}
	.error {
		color: var(--color-text-danger);
		font: 400 14px/20px var(--font-sans);
	}
	.hint {
		color: var(--color-text-muted);
		font: 400 14px/20px var(--font-sans);
	}
</style>
