<script lang="ts" module>
	// The deck css is scoped to `div.marpit > section`, so one <style> per distinct css is enough
	// no matter how many slides and thumbnails are on screen.
	const injected = new Map<string, HTMLStyleElement>();

	function ensureCss(css: string): void {
		if (!css || injected.has(css)) return;
		const el = document.createElement('style');
		el.dataset.deckCss = '';
		el.textContent = css;
		document.head.append(el);
		injected.set(css, el);
	}
</script>

<script lang="ts">
	import type { Snippet } from 'svelte';

	interface Props {
		html: string;
		css: string;
		/**
		 * Called for every `<div data-exercise="k">` mount point after the slide html is in the DOM.
		 * Returns a cleanup function.
		 */
		mountExercise?: (el: HTMLElement, k: number) => () => void;
		/** Drawn on top of the slide, inside the scaled 1280x720 canvas. */
		overlay?: Snippet;
		label?: string;
	}
	let { html, css, mountExercise, overlay, label }: Props = $props();

	const W = 1280;
	const H = 720;
	let box = $state<HTMLDivElement>();
	let content = $state<HTMLDivElement>();
	let scale = $state(0.3);

	$effect(() => {
		ensureCss(css);
	});

	$effect(() => {
		if (!box) return;
		const ro = new ResizeObserver(([entry]) => {
			if (entry) scale = entry.contentRect.width / W;
		});
		ro.observe(box);
		return () => ro.disconnect();
	});

	// Re-runs whenever the html changes, so exercise previews follow the slide.
	$effect(() => {
		html;
		if (!content || !mountExercise) return;
		const cleanups = [...content.querySelectorAll<HTMLElement>('[data-exercise]')].map((el) =>
			mountExercise(el, Number(el.dataset.exercise))
		);
		return () => cleanups.forEach((c) => c());
	});
</script>

<div class="slide" bind:this={box} role={label ? 'img' : undefined} aria-label={label}>
	<div class="canvas" style:width="{W}px" style:height="{H}px" style:transform="scale({scale})">
		<div class="marpit" bind:this={content}>{@html html}</div>
		{#if overlay}<div class="overlay">{@render overlay()}</div>{/if}
	</div>
</div>

<style>
	.slide {
		position: relative;
		width: 100%;
		aspect-ratio: 16 / 9;
		overflow: hidden;
		background: #fff;
	}
	.canvas {
		position: absolute;
		top: 0;
		left: 0;
		transform-origin: top left;
	}
	/* Exercise slides: heading across, exercises side by side. */
	.marpit :global(section:has([data-exercise]):not([data-results])) {
		display: grid;
		grid-template-columns: minmax(0, 1fr) minmax(0, 1fr);
		grid-auto-rows: max-content;
		align-content: start;
		gap: 0 48px;
	}
	.marpit :global(section:has([data-exercise]):not([data-results]) > :not([data-exercise])) {
		grid-column: 1 / -1;
	}
	.marpit :global(section:not([data-results]) > [data-exercise]:only-of-type) {
		grid-column: 1 / -1;
	}
	.overlay {
		position: absolute;
		inset: 0;
		pointer-events: none;
	}
	.overlay :global(*) {
		pointer-events: auto;
	}
</style>
