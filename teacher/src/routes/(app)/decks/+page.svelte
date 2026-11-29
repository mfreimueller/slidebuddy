<script lang="ts">
	import PageHeader from '#lib/components/PageHeader.svelte';
</script>

<svelte:head><title>Decks · SlideBuddy</title></svelte:head>

<PageHeader title="Decks" subtitle="From your slide repository. Push your changes to GitHub, then sync." />

<div class="empty">
	<h2 class="t-h3">No decks yet</h2>
	<p class="t-body-m">Decks live in decks/&lt;name&gt;/deck.md of your slide repository. Sync to load them.</p>
</div>

<style>
	.empty {
		display: flex;
		flex-direction: column;
		gap: var(--space-2);
		padding: var(--space-10) var(--space-6);
		border: var(--border-width-thin) dashed var(--color-border-strong);
		border-radius: var(--radius-lg);
		background: var(--color-bg-surface);
		text-align: center;
	}
	p {
		color: var(--color-text-muted);
	}
</style>
