<script lang="ts">
	import { withApiOrigin } from '#lib/assets.js';
	import { t } from '#lib/i18n/index.svelte.js';
	// Renders one Marp slide. Marp's inline-SVG output (viewBox 1280x720) scales to the width of
	// the container by itself, so the 16:9 box needs no JS: the svg keeps the ratio at any width.
	// The deck CSS is injected once by the viewer; it is scoped to `div.marpit`.
	let { html }: { html: string | null } = $props();
</script>

<div class="frame">
	{#if html}
		<div class="marpit">{@html withApiOrigin(html)}</div>
	{:else}
		<div class="loading" aria-busy="true">{t.common.loading}</div>
	{/if}
</div>

<style>
	.frame {
		position: relative;
		width: 100%;
		aspect-ratio: 16 / 9;
		overflow: hidden;
		border: var(--border-width-thin) solid var(--color-border-default);
		border-radius: var(--radius-lg);
		background: var(--color-bg-surface);
	}
	.frame :global(.marpit),
	.frame :global(.marpit > svg) {
		display: block;
		width: 100%;
		height: 100%;
	}
	.loading {
		display: grid;
		place-items: center;
		height: 100%;
		color: var(--color-text-subtle);
	}
</style>
