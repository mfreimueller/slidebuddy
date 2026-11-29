<script lang="ts">
	import type { Snippet } from 'svelte';

	interface Props {
		tone?: 'live' | 'neutral' | 'info' | 'correct' | 'incorrect' | 'partial';
		/** Small status dot before the text (e.g. "Presenting now"). */
		dot?: boolean;
		children: Snippet;
	}
	let { tone = 'neutral', dot = false, children }: Props = $props();
</script>

<span class="badge {tone}">
	{#if dot}<span class="dot" aria-hidden="true"></span>{/if}
	{@render children()}
</span>

<style>
	.badge {
		display: inline-flex;
		align-items: center;
		gap: 6px;
		padding: 4px 12px;
		border-radius: var(--radius-full);
		font: 600 13px/16px var(--font-sans);
		white-space: nowrap;
	}
	.dot {
		width: 8px;
		height: 8px;
		border-radius: var(--radius-full);
		background: currentColor;
	}
	.live {
		background: var(--color-bg-live);
		color: var(--color-text-live);
	}
	.live .dot {
		background: var(--color-status-live);
	}
	.neutral {
		background: var(--color-bg-subtle);
		color: var(--color-text-secondary);
	}
	.info {
		background: var(--color-bg-selected);
		color: var(--color-text-info);
	}
	.correct {
		background: var(--color-bg-correct);
		color: var(--color-text-correct);
	}
	.incorrect {
		background: var(--color-bg-incorrect);
		color: var(--color-text-incorrect);
	}
	.partial {
		background: var(--color-bg-partial);
		color: var(--color-text-partial);
	}
</style>
