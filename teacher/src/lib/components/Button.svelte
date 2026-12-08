<script lang="ts">
	import type { Snippet } from 'svelte';

	interface Props {
		variant?: 'primary' | 'secondary' | 'danger' | 'ghost';
		size?: 'm' | 'l';
		type?: 'button' | 'submit';
		href?: string;
		disabled?: boolean;
		loading?: boolean;
		block?: boolean;
		/** Accessible name when the visible text alone is ambiguous (e.g. "Remove" in a list). */
		ariaLabel?: string;
		onclick?: (e: MouseEvent) => void;
		/** Optional leading icon, e.g. `{#snippet icon()}<Icon name="plus" />{/snippet}`. */
		icon?: Snippet;
		children: Snippet;
	}
	let {
		variant = 'primary',
		size = 'm',
		type = 'button',
		href,
		disabled = false,
		loading = false,
		block = false,
		ariaLabel,
		onclick,
		icon,
		children
	}: Props = $props();
</script>

{#if href}
	<a class="btn {variant} {size}" class:block {href} aria-label={ariaLabel}>
		{#if icon}{@render icon()}{/if}{@render children()}
	</a>
{:else}
	<button class="btn {variant} {size}" class:block {type} disabled={disabled || loading} aria-busy={loading} aria-label={ariaLabel} {onclick}>
		{#if icon}{@render icon()}{/if}{@render children()}
	</button>
{/if}

<style>
	.btn {
		display: inline-flex;
		align-items: center;
		justify-content: center;
		gap: var(--space-2);
		border: var(--border-width-default) solid transparent;
		font-family: var(--font-sans);
		text-decoration: none;
		cursor: pointer;
		white-space: nowrap;
	}
	.m {
		min-height: 40px;
		padding: 0 var(--space-5);
		border-radius: var(--radius-md);
		font-size: 15px;
		font-weight: 700;
		line-height: 20px;
	}
	.l {
		min-height: 54px;
		padding: 0 var(--space-6);
		border-radius: var(--radius-lg);
		font-size: 18px;
		font-weight: 700;
		line-height: 22px;
	}
	.block {
		display: flex;
		width: 100%;
	}
	.primary {
		background: var(--color-bg-primary);
		color: var(--color-text-inverse);
	}
	.primary:hover:not(:disabled) {
		background: var(--color-bg-primary-hover);
	}
	.secondary {
		background: var(--color-bg-surface);
		border-color: var(--color-border-strong);
		color: var(--color-text-primary);
	}
	.secondary:hover:not(:disabled) {
		background: var(--color-bg-subtle);
	}
	.danger {
		background: var(--color-bg-incorrect);
		color: var(--color-text-danger);
	}
	.danger:hover:not(:disabled) {
		border-color: var(--color-border-incorrect);
	}
	.ghost {
		background: transparent;
		color: var(--color-text-action);
	}
	.ghost:hover:not(:disabled) {
		background: var(--color-bg-selected);
	}
	.btn:disabled {
		opacity: 0.55;
		cursor: not-allowed;
	}
</style>
