<script lang="ts">
	// One real input (autofill, paste, screen readers) drawn as six boxes.
	import { cleanPin } from '#lib/student.js';

	interface Props {
		label: string;
		value: string;
		error?: string | null;
		length?: number;
	}
	let { label, value = $bindable(), error = null, length = 6 }: Props = $props();
	const uid = $props.id();
	let focused = $state(false);
</script>

<div class="field">
	<label for="{uid}-pin" class="t-eyebrow">{label}</label>
	<div class="wrap">
		<input
			id="{uid}-pin"
			type="text"
			inputmode="numeric"
			autocomplete="one-time-code"
			maxlength={length + 4}
			pattern="[0-9]*"
			aria-invalid={error ? 'true' : undefined}
			aria-describedby={error ? `${uid}-err` : undefined}
			bind:value={() => value, (v) => (value = cleanPin(v))}
			onfocus={() => (focused = true)}
			onblur={() => (focused = false)}
		/>
		<div class="boxes" aria-hidden="true">
			{#each Array.from({ length }) as _, i (i)}
				<span class="box" class:active={focused && i === Math.min(value.length, length - 1)} class:bad={!!error}>
					{value[i] ?? ''}
				</span>
			{/each}
		</div>
	</div>
	{#if error}<p id="{uid}-err" class="error" role="alert">{error}</p>{/if}
</div>

<style>
	.field {
		display: flex;
		flex-direction: column;
		gap: var(--space-2);
	}
	label {
		color: var(--color-text-muted);
	}
	.wrap {
		position: relative;
	}
	input {
		position: absolute;
		inset: 0;
		width: 100%;
		height: 100%;
		opacity: 0;
		font-size: 16px;
		cursor: text;
	}
	.boxes {
		display: grid;
		grid-template-columns: repeat(6, 1fr);
		gap: var(--space-2);
		pointer-events: none;
	}
	.box {
		display: grid;
		place-items: center;
		height: 56px;
		border: var(--border-width-default) solid var(--color-border-default);
		border-radius: var(--radius-md);
		background: var(--color-bg-surface);
		font: 600 22px/1 var(--font-mono);
	}
	.box.active {
		border-color: var(--color-border-selected);
	}
	.box.bad {
		border-color: var(--color-text-incorrect);
	}
	.wrap:has(input:focus-visible) .box.active {
		outline: 2px solid var(--color-border-selected);
		outline-offset: 1px;
	}
	.error {
		margin: 0;
		color: var(--color-text-incorrect);
		font: 400 14px/20px var(--font-sans);
	}
</style>
