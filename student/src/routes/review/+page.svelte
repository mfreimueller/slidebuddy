<script lang="ts">
	import { withApiOriginCss } from '#lib/assets.js';
	import { deckStyleElement } from '#lib/deckStyle.js';
	import { goto } from '$app/navigation';
	import { resolve } from '$app/paths';
	import { page } from '$app/state';
	import { onMount } from 'svelte';
	import { ApiError } from '#lib/api.js';
	import AccessRevoked from '#lib/components/AccessRevoked.svelte';
	import { handleSignedOut, isRevoked } from '#lib/course_guard.js';
	import { fetchReview, reviewQuery, reviewSourceFromParams } from '#lib/student.js';
	import Badge from '#lib/components/Badge.svelte';
	import Button from '#lib/components/Button.svelte';
	import ExerciseSlide from '#lib/components/ExerciseSlide.svelte';
	import Icon from '#lib/components/Icon.svelte';
	import SlideRail from '#lib/components/SlideRail.svelte';
	import { rail } from '#lib/rail.svelte.js';
	import SlideStage from '#lib/components/SlideStage.svelte';
	import SlideView from '#lib/components/SlideView.svelte';
	import TopBar from '#lib/components/TopBar.svelte';
	import { errorText, t } from '#lib/i18n/index.svelte.js';
	import { slideTitle } from '#lib/live.svelte.js';
	import { asExerciseSlide, isExerciseSlide } from '#lib/reviewSlides.js';
	import type { ReviewResponse } from '#lib/types.js';
	import { loadSession } from '#lib/student.js';

	// Review code (?code=) or a course deck (?course=&deck=): only the fetch differs.
	const source = reviewSourceFromParams(page.url.searchParams);

	let review = $state<ReviewResponse | null>(null);
	let problem = $state<'notfound' | 'error' | 'revoked' | null>(null);
	let loadError = $state('');
	// Position in review.slides (0-based). Slide numbers shown to the student are positions, 1..N.
	let pos = $state(0);

	onMount(async () => {
		if (!source) {
			problem = 'notfound';
			return;
		}
		try {
			review = await fetchReview(source);
		} catch (e) {
			if (handleSignedOut(e)) return;
			if (isRevoked(e)) {
				problem = 'revoked';
				return;
			}
			if (e instanceof ApiError && (e.status === 404 || e.status === 410)) problem = 'notfound';
			else {
				problem = 'error';
				loadError = errorText(e);
			}
		}
	});

	const slides = $derived(review?.slides ?? []);
	const total = $derived(slides.length);
	const current = $derived(slides[pos]);
	const titles = $derived(slides.map((s, i) => slideTitle(s.html) ?? t.common.slideN(i + 1)));

	function step(d: number) {
		pos = Math.min(total - 1, Math.max(0, pos + d));
	}

	function onKey(e: KeyboardEvent) {
		const t = e.target as HTMLElement | null;
		if (t && (t.tagName === 'INPUT' || t.tagName === 'TEXTAREA' || t.isContentEditable)) return;
		if (e.key === 'ArrowLeft') step(-1);
		else if (e.key === 'ArrowRight') step(1);
	}

	const printHref = `${resolve('/review/print')}${source ? reviewQuery(source) : ''}`;
	const isCourse = source?.kind === 'course';
	function backToStart() {
		void goto(isCourse && source ? `${resolve('/course')}?id=${encodeURIComponent(source.courseId)}` : resolve('/'));
	}
</script>

<svelte:window onkeydown={onKey} />
<svelte:head>
	<title>{review?.title ?? t.reviewPage.pageTitle} · SlideBuddy</title>
	{#if review?.css}
		{@html deckStyleElement(withApiOriginCss(review.css))}
	{/if}
</svelte:head>

{#if problem === 'revoked'}
	<AccessRevoked name={loadSession()?.name} />
{:else if problem}
	<TopBar />
	<main class="over">
		<div class="seal"><Icon name="x" size={56} /></div>
		{#if problem === 'notfound'}
			{#if isCourse}
				<h1 class="t-h1">{t.reviewPage.deckUnavailable}</h1>
				<p class="t-body-l">{t.reviewPage.deckUnavailableLead}</p>
			{:else}
				<h1 class="t-h1">{t.reviewPage.codeInvalid}</h1>
				<p class="t-body-l">{t.reviewPage.codeInvalidLead}</p>
			{/if}
		{:else}
			<h1 class="t-h1">{t.reviewPage.loadFailed}</h1>
			<p class="t-body-l">{loadError}</p>
		{/if}
		<Button variant="secondary" size="l" block onclick={backToStart}>{isCourse ? t.reviewPage.backToCourse : t.reviewPage.backToStart}</Button>
	</main>
{:else if !review}
	<TopBar />
	<main class="boot" aria-busy="true"><p>{t.common.loading}</p></main>
{:else}
	{@const r = review}
	<div class="viewer">
		<TopBar />
		<div class="layout" class:rail-collapsed={rail.collapsed}>
			<SlideRail current={pos + 1}>
				{#snippet head()}
					<h2 class="t-label-l mono">{r.title}</h2>
					<p class="t-body-s muted">{t.reviewPage.range(total)}</p>
				{/snippet}
				{@render list()}
			</SlideRail>

			<section class="main">
				<p class="banner">
					<strong>{t.common.review}</strong><span>{t.reviewPage.range(total)}</span>
				</p>
				<div class="titlebar">
					<h1 class="t-label-l mono">{review.title}</h1>
					<Badge tone="info">{t.common.review}</Badge>
				</div>

				<SlideStage
					fit={current && isExerciseSlide(current) ? 'scroll' : 'slide'}
					hasPrev={pos > 0}
					hasNext={pos < total - 1}
					onprev={() => step(-1)}
					onnext={() => step(1)}
					position={t.reviewPage.position(total ? pos + 1 : 0, total)}
				>
					{#if current && isExerciseSlide(current)}
						<!-- Keyed by slide: leaving a slide resets its self-check, nothing is stored. -->
						{#key current.index}
							<ExerciseSlide slide={asExerciseSlide(current)} selfCheck />
						{/key}
					{:else if current}
						<SlideView html={current.html} />
					{:else}
						<p class="t-body-m muted">{t.reviewPage.noSlides}</p>
					{/if}
				</SlideStage>

				<Button variant="secondary" size="l" block href={printHref}>{t.reviewPage.savePdf}</Button>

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
					{#if isExerciseSlide(s)}<Badge tone="info">{t.live.exercise}</Badge>{/if}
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
	.banner {
		display: flex;
		flex-wrap: wrap;
		gap: var(--space-4);
		margin: 0;
		padding: var(--space-4) var(--space-5);
		border-radius: var(--radius-lg);
		background: var(--color-bg-subtle);
		font: 400 15px/20px var(--font-sans);
		color: var(--color-text-secondary);
	}
	.banner strong {
		color: var(--color-text-primary);
	}
	.titlebar {
		display: flex;
		align-items: center;
		justify-content: space-between;
		gap: var(--space-3);
	}
	.titlebar :global(.badge) {
		display: none;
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
		.banner,
		.mobile-list {
			display: none;
		}
		.titlebar :global(.badge) {
			display: inline-flex;
		}
	}
</style>
