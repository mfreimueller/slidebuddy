<script lang="ts">
	import Button from '#lib/components/Button.svelte';
	import TopBar from '#lib/components/TopBar.svelte';
</script>

<svelte:head><title>Review · SlideBuddy</title></svelte:head>

<TopBar />
<main>
	<h1 class="t-h2">Review mode – coming next</h1>
	<Button variant="secondary" href="/">Back</Button>
</main>

<style>
	main {
		display: flex;
		flex-direction: column;
		align-items: flex-start;
		gap: var(--space-5);
		padding: var(--space-5);
	}
</style>
