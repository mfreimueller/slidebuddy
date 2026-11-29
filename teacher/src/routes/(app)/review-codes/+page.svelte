<script lang="ts">
	import PageHeader from '#lib/components/PageHeader.svelte';
</script>

<svelte:head><title>Review codes · SlideBuddy</title></svelte:head>

<PageHeader title="Review codes" subtitle="Give students a code to review a finished presentation." />

<div class="empty">
	<h2 class="t-h3">No review codes yet</h2>
	<p class="t-body-m">Create a review code from an ended presentation. It will show up here.</p>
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
