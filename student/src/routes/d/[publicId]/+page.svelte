<script lang="ts">
	import { withApiOriginCss } from '#lib/assets.js';
	import { deckStyleElement } from '#lib/deckStyle.js';
	import { page } from '$app/state';
	import { onMount } from 'svelte';
	import { api } from '#lib/api.js';
	import Badge from '#lib/components/Badge.svelte';
	import Button from '#lib/components/Button.svelte';
	import ExerciseSlide from '#lib/components/ExerciseSlide.svelte';
	import Icon from '#lib/components/Icon.svelte';
	import SlideRail from '#lib/components/SlideRail.svelte';
	import SlideStage from '#lib/components/SlideStage.svelte';
	import SlideView from '#lib/components/SlideView.svelte';
	import TopBar from '#lib/components/TopBar.svelte';
	import { errorText, t } from '#lib/i18n/index.svelte.js';
	import { slideTitle } from '#lib/live.svelte.js';
	import { rail } from '#lib/rail.svelte.js';
	import { exerciseSlideOf, PUBLIC_ID_PATTERN, publicProblem, type PublicProblem } from '#lib/publicDeck.js';
	import type { PublicDeckResponse } from '#lib/types.js';

	// Anonymous view of a public deck: no sign-in, no course, no session. The link itself is the credential.
	const publicId = page.params.publicId ?? '';

	let deck = $state<PublicDeckResponse | null>(null);
	let problem = $state<PublicProblem | null>(null);
	let loadError = $state('');
	// Position in deck.slides (0-based). Indices may have gaps (dashboards are left out), so numbers shown are positions.
	let pos = $state(0);

	async function load() {
		problem = null;
		if (!PUBLIC_ID_PATTERN.test(publicId)) {
			problem = 'notfound';
			return;
		}
		try {
			deck = await api<PublicDeckResponse>(`/public/decks/${encodeURIComponent(publicId)}`);
		} catch (e) {
			problem = publicProblem(e);
			if (problem === 'error') loadError = errorText(e);
		}
	}
	onMount(load);

	const slides = $derived(deck?.slides ?? []);
	const total = $derived(slides.length);
	const current = $derived(slides[pos]);
	const titles = $derived(slides.map((s, i) => slideTitle(s.html) ?? t.common.slideN(i + 1)));

	function step(d: number) {
		pos = Math.min(total - 1, Math.max(0, pos + d));
	}

	function onKey(e: KeyboardEvent) {
		const el = e.target as HTMLElement | null;
		if (el && (el.tagName === 'INPUT' || el.tagName === 'TEXTAREA' || el.isContentEditable)) return;
		if (e.key === 'ArrowLeft') step(-1);
		else if (e.key === 'ArrowRight') step(1);
	}
</script>

<svelte:window onkeydown={onKey} />
<svelte:head>
	<meta name="robots" content="noindex" />
	<title>{deck?.title ?? t.publicPage.pageTitle} · SlideBuddy</title>
	{#if deck?.css}
		{@html deckStyleElement(withApiOriginCss(deck.css))}
	{/if}
</svelte:head>

{#if problem}
	<TopBar />
	<main class="over">
		<div class="seal"><Icon name="x" size={56} /></div>
		{#if problem === 'notfound'}
			<h1 class="t-h1">{t.publicPage.notFound}</h1>
			<p class="t-body-l">{t.publicPage.notFoundLead}</p>
		{:else if problem === 'ratelimited'}
			<h1 class="t-h1">{t.publicPage.tooManyRequests}</h1>
			<p class="t-body-l">{t.publicPage.tooManyRequestsLead}</p>
		{:else if problem === 'network'}
			<h1 class="t-h1">{t.publicPage.networkError}</h1>
			<p class="t-body-l">{t.publicPage.networkErrorLead}</p>
		{:else}
			<h1 class="t-h1">{t.publicPage.loadFailed}</h1>
			<p class="t-body-l">{loadError}</p>
		{/if}
		{#if problem !== 'notfound'}
			<Button variant="secondary" size="l" block onclick={load}>{t.publicPage.retry}</Button>
		{/if}
	</main>
{:else if !deck}
	<TopBar />
	<main class="boot" aria-busy="true"><p>{t.common.loading}</p></main>
{:else}
	{@const d = deck}
	<div class="viewer">
		<TopBar />
		<div class="layout" class:rail-collapsed={rail.collapsed}>
			<SlideRail current={pos + 1}>
				{#snippet head()}
					<h2 class="t-label-l mono">{d.title}</h2>
					<p class="t-body-s muted">{t.publicPage.range(total)}</p>
				{/snippet}
				{@render list()}
			</SlideRail>

			<section class="main">
				<div class="titlebar">
					<h1 class="t-label-l mono">{d.title}</h1>
					<Badge tone="info">{t.publicPage.badge}</Badge>
				</div>

				<SlideStage
					fit={current?.kind === 'exercise' ? 'scroll' : 'slide'}
					hasPrev={pos > 0}
					hasNext={pos < total - 1}
					onprev={() => step(-1)}
					onnext={() => step(1)}
					position={t.reviewPage.position(total ? pos + 1 : 0, total)}
				>
					{#if current?.kind === 'exercise'}
						{#key current.index}
							<ExerciseSlide slide={exerciseSlideOf(current)} readOnly />
						{/key}
					{:else if current}
						<SlideView html={current.html} />
					{:else}
						<p class="t-body-m muted">{t.reviewPage.noSlides}</p>
					{/if}
				</SlideStage>

				<div class="mobile-list">{@render list()}</div>
			</section>
		</div>
	</div>
{/if}

{#snippet list()}
	<h2 class="t-eyebrow list-title">{t.common.slides}</h2>
	<ol class="slides">
		{#each slides as s, i (s.index)}
			<li>
				<button class="item" class:active={i === pos} aria-current={i === pos ? 'true' : undefined} onclick={() => (pos = i)}>
					<span class="num mono">{i + 1}</span>
					<span class="ttl">{titles[i]}</span>
				</button>
			</li>
		{/each}
	</ol>
{/snippet}

<style>
	.mono {
		font-family: var(--font-mono);
	}
	.muted {
		color: var(--color-text-muted);
	}
	.over {
		display: flex;
		flex-direction: column;
		align-items: center;
		gap: var(--space-5);
		max-width: 440px;
		margin: 0 auto;
		padding: var(--space-14) var(--space-5) var(--space-6);
		text-align: center;
	}
	.over p {
		color: var(--color-text-secondary);
	}
	.seal {
		display: grid;
		place-items: center;
		width: 112px;
		height: 112px;
		border-radius: var(--radius-full);
		background: var(--color-bg-selected);
		color: var(--color-text-action);
	}
	.boot {
		padding: var(--space-5);
		color: var(--color-text-muted);
	}
	.layout {
		display: block;
	}
	.main {
		display: flex;
		flex-direction: column;
		gap: var(--space-5);
		padding: 0 var(--space-5) var(--space-8);
	}
	.titlebar {
		display: flex;
		align-items: center;
		justify-content: space-between;
		gap: var(--space-3);
	}
	.list-title {
		margin: var(--space-3) 0 var(--space-2);
		color: var(--color-text-muted);
	}
	.slides {
		display: flex;
		flex-direction: column;
		margin: 0;
		padding: 0;
		list-style: none;
	}
	.item {
		display: flex;
		align-items: center;
		gap: var(--space-4);
		width: 100%;
		min-height: 48px;
		padding: var(--space-2) var(--space-3);
		border: 0;
		border-radius: var(--radius-md);
		background: transparent;
		font: inherit;
		color: inherit;
		text-align: left;
		cursor: pointer;
	}
	.item.active {
		background: var(--color-bg-selected);
		color: var(--color-text-action);
	}
	.num {
		width: 28px;
		flex-shrink: 0;
		color: var(--color-text-muted);
	}
	.item.active .num {
		color: var(--color-text-action);
	}
	.ttl {
		flex: 1;
		min-width: 0;
	}
	@media (min-width: 900px) {
		.layout {
			display: grid;
			grid-template-columns: 264px 1fr;
			min-height: calc(100vh - 73px);
		}
		@media (prefers-reduced-motion: no-preference) {
			.layout {
				transition: grid-template-columns 0.2s ease;
			}
		}
		.layout.rail-collapsed {
			grid-template-columns: 56px 1fr;
		}
		.rail-collapsed .main {
			max-width: 1280px;
		}
		.main {
			width: 100%;
			max-width: 1000px;
			margin: 0 auto;
			padding: var(--space-8);
		}
		.mobile-list {
			display: none;
		}
	}
</style>
