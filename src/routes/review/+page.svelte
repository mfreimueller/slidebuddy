<script lang="ts">
	import { withApiOriginCss } from '#lib/assets.js';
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
	import Icon from '#lib/components/Icon.svelte';
	import SlideView from '#lib/components/SlideView.svelte';
	import TopBar from '#lib/components/TopBar.svelte';
	import { slideTitle } from '#lib/live.svelte.js';
	import type { ReviewResponse } from '#lib/types.js';
	import { loadSession } from '#lib/student.js';

	// Review code (?code=) or a course deck (?course=&deck=): only the fetch differs.
	const source = reviewSourceFromParams(page.url.searchParams);

	let review = $state<ReviewResponse | null>(null);
	let problem = $state<'notfound' | 'error' | 'revoked' | null>(null);
	let errorText = $state('');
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
				errorText = e instanceof ApiError ? e.message : 'Something went wrong.';
			}
		}
	});

	const slides = $derived(review?.slides ?? []);
	const total = $derived(slides.length);
	const current = $derived(slides[pos]);
	const titles = $derived(slides.map((s, i) => slideTitle(s.html) ?? `Slide ${i + 1}`));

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
	<title>{review?.title ?? 'Review'} · SlideBuddy</title>
	{#if review?.css}
		{@html `<style id="deck-css">${withApiOriginCss(review.css).replace(/<\/style/gi, '')}</style>`}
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
				<h1 class="t-h1">This deck isn’t available</h1>
				<p class="t-body-l">It may not be unlocked for your course (any more).</p>
			{:else}
				<h1 class="t-h1">This review code doesn’t work (any more)</h1>
				<p class="t-body-l">The code may have been typed wrong, or your teacher turned the review off. Ask them for a new one.</p>
			{/if}
		{:else}
			<h1 class="t-h1">Couldn’t load the review</h1>
			<p class="t-body-l">{errorText}</p>
		{/if}
		<Button variant="secondary" size="l" block onclick={backToStart}>{isCourse ? 'Back to the course' : 'Back to start'}</Button>
	</main>
{:else if !review}
	<TopBar />
	<main class="boot" aria-busy="true"><p>Loading…</p></main>
{:else}
	<div class="viewer">
		<TopBar />
		<div class="layout">
			<aside class="rail">
				<div class="rail-head">
					<h2 class="t-label-l mono">{review.title}</h2>
					<p class="t-body-s muted">Slides 1–{review.maxSlide} · exercises hidden</p>
				</div>
				{@render list()}
			</aside>

			<section class="main">
				<p class="banner">
					<strong>Review</strong><span>Slides 1–{review.maxSlide} · exercises hidden</span>
				</p>
				<div class="titlebar">
					<h1 class="t-label-l mono">{review.title}</h1>
					<Badge tone="info">Review</Badge>
				</div>

				{#if current}
					<SlideView html={current.html} />
				{:else}
					<p class="t-body-m muted">There are no slides to show in this review.</p>
				{/if}

				<nav class="nav" aria-label="Slides">
					<Button variant="secondary" size="l" disabled={pos <= 0} onclick={() => step(-1)}>
						{#snippet icon()}<Icon name="arrow-left" />{/snippet}
						<span class="lbl">Previous</span>
					</Button>
					<span class="posn t-label-m">Slide {total ? pos + 1 : 0} of {total}</span>
					<Button variant="secondary" size="l" disabled={pos >= total - 1} onclick={() => step(1)}>
						<span class="lbl">Next</span>
						{#snippet icon()}<Icon name="arrow-right" />{/snippet}
					</Button>
				</nav>

				<Button variant="secondary" size="l" block href={printHref}>Save as PDF</Button>

				<div class="mobile-list">{@render list()}</div>
			</section>
		</div>
	</div>
{/if}

{#snippet list()}
	<h2 class="t-eyebrow list-title">Slides</h2>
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
	.rail {
		display: none;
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
	.nav {
		display: grid;
		grid-template-columns: auto 1fr auto;
		align-items: center;
		gap: var(--space-3);
	}
	.posn {
		text-align: center;
		color: var(--color-text-secondary);
	}
	.lbl {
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
		.rail {
			display: block;
			padding: var(--space-6) var(--space-4);
			border-right: var(--border-width-thin) solid var(--color-border-default);
			background: var(--color-bg-surface);
		}
		.rail-head {
			padding: 0 var(--space-3);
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
		.nav {
			grid-template-columns: auto auto auto;
			justify-content: center;
		}
		.lbl {
			display: inline;
		}
	}
</style>
