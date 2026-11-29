<script lang="ts">
	import type { Snippet } from 'svelte';

	interface Props {
		title: string;
		subtitle?: string;
		children: Snippet;
	}
	let { title, subtitle, children }: Props = $props();
</script>

<section>
	<header>
		<h2>{title}</h2>
		{#if subtitle}<p>{subtitle}</p>{/if}
	</header>
	{@render children()}
</section>

<style>
	section {
		display: flex;
		flex-direction: column;
		gap: 16px;
		padding: 24px;
		border: var(--border-width-thin) solid var(--color-border-default);
		border-radius: var(--radius-md);
		background: var(--color-bg-surface);
	}
	header {
		display: flex;
		flex-direction: column;
		gap: 4px;
	}
	h2 {
		font-size: 16px;
		font-weight: 600;
	}
	p {
		color: var(--color-text-muted);
		font-size: 13px;
	}
</style>
