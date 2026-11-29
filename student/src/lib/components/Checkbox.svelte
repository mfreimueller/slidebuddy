<script lang="ts">
	import type { Snippet } from 'svelte';
	import Icon from './Icon.svelte';

	interface Props {
		checked: boolean;
		children: Snippet;
	}
	let { checked = $bindable(), children }: Props = $props();
</script>

<label class="checkbox">
	<input type="checkbox" bind:checked />
	<span class="box" aria-hidden="true">
		{#if checked}<Icon name="check" size={16} />{/if}
	</span>
	<span class="text">{@render children()}</span>
</label>

<style>
	.checkbox {
		position: relative;
		display: inline-flex;
		align-items: center;
		gap: var(--space-3);
		font: 400 16px/24px var(--font-sans);
		cursor: pointer;
	}
	input {
		position: absolute;
		width: 24px;
		height: 24px;
		margin: 0;
		opacity: 0;
		cursor: pointer;
	}
	.box {
		display: grid;
		place-items: center;
		flex-shrink: 0;
		width: 24px;
		height: 24px;
		border: var(--border-width-default) solid var(--color-border-strong);
		border-radius: 6px;
		background: var(--color-bg-surface);
		color: var(--color-text-inverse);
	}
	input:checked + .box {
		border-color: var(--color-bg-primary);
		background: var(--color-bg-primary);
	}
	input:focus-visible + .box {
		outline: var(--border-width-strong) solid var(--color-border-selected);
		outline-offset: 2px;
	}
</style>
