<script lang="ts">
	import { withApiOrigin, withApiOriginCss } from '#lib/assets.js';
	import { deckStyleElement, scopeDeckCss } from '#lib/deckStyle.js';
	// Print layout: every slide once, 1280x720, one per page, no app chrome. Waits for fonts and
	// images, then opens the print dialog. `?noprint=1` skips the dialog (automated checks).
	import { page } from '$app/state';
	import { onMount } from 'svelte';
	import { t } from '#lib/i18n/index.svelte.js';
	import { plainSlides } from '#lib/reviewSlides.js';
	import Button from './Button.svelte';

	interface Props {
		title: string;
		decks: { css: string; slides: { index: number; kind?: 'slide' | 'exercise'; html: string }[] }[];
		backHref: string;
	}
	let { title, decks, backHref }: Props = $props();

	let ready = $state(false);

	function imagesLoaded(root: ParentNode): Promise<unknown> {
		const imgs = Array.from(root.querySelectorAll('img'));
		return Promise.all(
			imgs.map((img) =>
				img.complete
					? Promise.resolve()
					: new Promise((r) => {
							img.addEventListener('load', r);
							img.addEventListener('error', r);
						})
			)
		);
	}

	onMount(() => {
		let cancelled = false;
		(async () => {
			// Slides come in through {@html}; wait one frame so their images exist in the DOM.
			await new Promise((r) => requestAnimationFrame(r));
			await Promise.all([document.fonts.ready, imagesLoaded(document)]);
			if (cancelled) return;
			ready = true;
			if (page.url.searchParams.get('noprint') !== '1') window.print();
		})();
		return () => (cancelled = true);
	});
</script>

<svelte:head>
	<title>{t.print.pageTitle(title)}</title>
	{#each decks as d, n (n)}
		{@html deckStyleElement(withApiOriginCss(scopeDeckCss(d.css, n)), `deck-css-${n}`)}
	{/each}
	{@html '<style>@page { size: 1280px 720px; margin: 0 }</style>'}
</svelte:head>

<div class="hint">
	<p>{t.print.hint}</p>
	<Button onclick={() => window.print()} disabled={!ready}>{t.print.print}</Button>
	<Button variant="ghost" href={backHref}>{t.print.back}</Button>
</div>

<div class="pages" data-ready={ready}>
	<!-- The .page elements stay direct siblings: `.page:last-child` is the end of the whole document. -->
	{#each decks as d, n (n)}
		{#each plainSlides(d.slides) as s (s.index)}
			<div class="page"><div class="marpit deck-{n}">{@html withApiOrigin(s.html)}</div></div>
		{/each}
	{/each}
</div>

<style>
	:global(body) {
		margin: 0;
	}
	.hint {
		display: flex;
		align-items: center;
		gap: var(--space-4);
		padding: var(--space-4) var(--space-5);
		background: var(--color-bg-subtle);
		font: 400 15px/20px var(--font-sans);
	}
	.hint p {
		flex: 1;
		margin: 0;
	}
	.pages {
		display: flex;
		flex-direction: column;
		align-items: flex-start;
		gap: var(--space-5);
		padding: var(--space-5);
		overflow-x: auto;
	}
	.page {
		position: relative;
		width: 1280px;
		height: 720px;
		flex-shrink: 0;
		overflow: hidden;
		background: #fff;
		border: 1px solid var(--color-border-default);
	}
	.page :global(.marpit),
	.page :global(.marpit > svg) {
		display: block;
		width: 1280px;
		height: 720px;
	}
	@media print {
		.hint {
			display: none;
		}
		.pages {
			display: block;
			padding: 0;
			overflow: visible;
		}
		.page {
			border: 0;
			break-after: page;
			break-inside: avoid;
		}
		.page:last-child {
			break-after: auto;
		}
	}
</style>
