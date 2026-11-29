<script lang="ts">
	import Badge from './Badge.svelte';
	import Icon from './Icon.svelte';

	// Verdict is always icon + word + colour, never colour alone.
	let { score, correct }: { score: number; correct: boolean } = $props();
	const percent = $derived(Math.round(score * 100));
</script>

{#if correct}
	<Badge tone="correct"><Icon name="check" size={14} />Correct</Badge>
{:else if score > 0}
	<Badge tone="partial"><Icon name="half" size={14} />Partly right · {percent}%</Badge>
{:else}
	<Badge tone="incorrect"><Icon name="x" size={14} />Not quite</Badge>
{/if}
