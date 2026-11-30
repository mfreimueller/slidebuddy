<script lang="ts">
	import { withApiOrigin } from '#lib/assets.js';
	import { t } from '#lib/i18n/index.svelte.js';
	// Renders one Marp slide. The slide is laid out 1:1 at 1280x720 and scaled with a CSS transform,
	// because WebKit (all iOS browsers) does not scale HTML inside an SVG foreignObject by the svg
	// viewBox (WebKit bug 23113). The deck CSS is injected once by the viewer; it is scoped to `div.marpit`.
	let { html }: { html: string | null } = $props();

	let rect = $state<DOMRectReadOnly>();
	const scale = $derived((rect?.width ?? 0) / 1280);
</script>

<div class="frame" bind:contentRect={rect}>
	{#if html}
		<div class="marpit" style:transform={`scale(${scale})`}>{@html withApiOrigin(html)}</div>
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
	.frame :global(.marpit) {
		position: absolute;
		top: 0;
		left: 0;
		width: 1280px;
		height: 720px;
		transform-origin: 0 0;
	}
	.frame :global(.marpit > svg) {
		display: block;
		width: 1280px;
		height: 720px;
	}
	.loading {
		display: grid;
		place-items: center;
		height: 100%;
		color: var(--color-text-subtle);
	}
</style>
