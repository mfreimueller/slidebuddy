<script lang="ts">
	import { t } from '#lib/i18n/index.svelte.js';
	import Badge from './Badge.svelte';
	import Icon from './Icon.svelte';

	// Verdict is always icon + word + colour, never colour alone.
	let { score, correct }: { score: number; correct: boolean } = $props();
	const percent = $derived(Math.round(score * 100));
</script>

{#if correct}
	<Badge tone="correct"><Icon name="check" size={14} />{t.exercise.verdictCorrect}</Badge>
{:else if score > 0}
	<Badge tone="partial"><Icon name="half" size={14} />{t.exercise.verdictPartly(percent)}</Badge>
{:else}
	<Badge tone="incorrect"><Icon name="x" size={14} />{t.exercise.verdictNotQuite}</Badge>
{/if}
