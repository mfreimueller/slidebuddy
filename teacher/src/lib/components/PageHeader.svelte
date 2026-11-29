<script lang="ts">
	import type { Snippet } from 'svelte';
	import { t } from '#lib/i18n/index.svelte.js';

	interface Props {
		title: string;
		subtitle?: string;
		crumbs?: { label: string; href?: string }[];
		actions?: Snippet;
	}
	let { title, subtitle, crumbs = [], actions }: Props = $props();
</script>

<header>
	<div class="titles">
		{#if crumbs.length}
			<nav aria-label={t.common.breadcrumb}>
				{#each crumbs as c, i}
					{#if c.href}<a href={c.href}>{c.label}</a>{:else}<span>{c.label}</span>{/if}
					{#if i < crumbs.length - 1}<span aria-hidden="true">/</span>{/if}
				{/each}
			</nav>
		{/if}
		<h1>{title}</h1>
		{#if subtitle}<p>{subtitle}</p>{/if}
	</div>
	{#if actions}<div class="actions">{@render actions()}</div>{/if}
</header>

<style>
	header {
		display: flex;
		justify-content: space-between;
		align-items: flex-start;
		gap: 16px;
		flex-wrap: wrap;
		margin-bottom: var(--space-8);
	}
	.titles {
		display: flex;
		flex-direction: column;
		gap: 6px;
	}
	nav {
		display: flex;
		gap: 8px;
		color: var(--color-text-muted);
		font-size: 13px;
	}
	nav a {
		color: inherit;
		text-decoration: none;
	}
	nav a:hover {
		text-decoration: underline;
	}
	h1 {
		font: 700 32px/40px var(--font-sans);
		letter-spacing: -0.01em;
	}
	p {
		color: var(--color-text-muted);
	}
	.actions {
		display: flex;
		flex-wrap: wrap;
		gap: 10px;
		align-items: center;
	}
</style>
