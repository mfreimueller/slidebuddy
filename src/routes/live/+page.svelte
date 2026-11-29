<script lang="ts">
	import { goto } from '$app/navigation';
	import { resolve } from '$app/paths';
	import { page } from '$app/state';
	import { onMount } from 'svelte';
	import Badge from '#lib/components/Badge.svelte';
	import Button from '#lib/components/Button.svelte';
	import ExerciseSlide from '#lib/components/ExerciseSlide.svelte';
	import Icon from '#lib/components/Icon.svelte';
	import SlideView from '#lib/components/SlideView.svelte';
	import TopBar from '#lib/components/TopBar.svelte';
	import { LiveViewer, slideTitle } from '#lib/live.svelte.js';
	import { clearJoined, loadJoined } from '#lib/session.svelte.js';
	import type { AnswerPayload } from '#lib/types.js';

	const code = (page.url.searchParams.get('code') ?? '').toUpperCase();
	const joined = code ? loadJoined(code) : null;

	let viewer = $state<LiveViewer | null>(null);
	let lastTitle = $state('');

	onMount(() => {
		if (!joined) {
			void goto(resolve('/') + (code ? `?code=${code}` : ''), { replaceState: true });
			return;
		}
		const v = new LiveViewer(code, joined.token);
		viewer = v;
		v.start();
		return () => v.stop();
	});

	// Forget the token once the presentation is over, so "Join another" starts clean.
	$effect(() => {
		if (viewer?.problem) clearJoined(code);
	});
	$effect(() => {
		if (viewer?.state?.title) lastTitle = viewer.state.title;
	});

	const st = $derived(viewer?.state ?? null);
	const visible = $derived(st?.visible ?? []);
	const newest = $derived(Math.max(0, ...visible));
	const current = $derived(viewer?.current ?? 0);
	const idx = $derived(visible.indexOf(current));
	const hasPrev = $derived(idx > 0);
	const hasNext = $derived(idx >= 0 && idx < visible.length - 1);
	const slide = $derived(viewer && current ? viewer.slide(current) : undefined);
	const isExercise = $derived(st?.kinds[current - 1] === 'exercise');
	const answerNow = $derived(!!st?.running && st.running.slide === current);
	// The first slide after the newest visible one is on the projector; only its number is known.
	// Dashboard slides are never visible, so skip them when looking for it.
	const lockedNumber = $derived.by(() => {
		// While an exercise runs, the projector is on that (visible) slide: nothing is locked "on the projector".
		if (!st || st.running) return null;
		for (let i = newest + 1; i <= st.slideCount; i++) if (st.kinds[i - 1] !== 'dashboard') return i;
		return null;
	});
	// A dashboard right after the newest slide means the teacher may be on the results slide, which
	// students never see: the number of the projector slide is then not knowable.
	const afterDashboard = $derived(!!st && st.kinds[newest] === 'dashboard');
	const onNewest = $derived(current === newest);

	function onKey(e: KeyboardEvent) {
		const t = e.target as HTMLElement | null;
		if (t && (t.tagName === 'INPUT' || t.tagName === 'TEXTAREA' || t.isContentEditable)) return;
		if (e.key === 'ArrowLeft') viewer?.step(-1);
		else if (e.key === 'ArrowRight') viewer?.step(1);
	}

	function titleOf(i: number): string {
		const t = slideTitle(viewer?.slide(i)?.html);
		return t ?? `Slide ${i}`;
	}

	async function submit(answers: { exerciseId: string; payload: AnswerPayload }[]) {
		await viewer!.submit(current, answers);
	}

	function joinAnother() {
		void goto(resolve('/'));
	}
</script>

<svelte:window onkeydown={onKey} />
<svelte:head>
	<title>{st?.title ?? 'Live'} · SlideBuddy</title>
	{#if viewer?.css}
		{@html `<style id="deck-css">${viewer.css.replace(/<\/style/gi, '')}</style>`}
	{/if}
</svelte:head>

{#if viewer?.problem}
	<div class="screen">
		<TopBar />
		<main class="over">
			<div class="seal"><Icon name={viewer.problem === 'ended' ? 'check' : 'x'} size={56} /></div>
			{#if viewer.problem === 'ended'}
				<h1 class="t-h1">Presentation over</h1>
				<p class="t-body-l">
					{lastTitle ? `“${lastTitle}” has` : 'The presentation has'} ended. If your teacher posts a review code, you can look
					through the slides again.
				</p>
			{:else}
				<h1 class="t-h1">You were removed</h1>
				<p class="t-body-l">Your teacher removed you from this presentation. Ask them if this was a mistake.</p>
			{/if}
			<Button variant="secondary" size="l" block onclick={joinAnother}>Join another presentation</Button>
		</main>
	</div>
{:else if !st}
	<TopBar name={joined?.name} />
	<main class="boot" aria-busy="true">
		{#if viewer?.offline}<p class="banner offline" role="status">Reconnecting…</p>{:else}<p>Loading…</p>{/if}
	</main>
{:else}
	<div class="viewer">
		<TopBar name={joined?.name} />
		{#if viewer?.offline}<p class="banner offline" role="status">Reconnecting…</p>{/if}
		<div class="layout">
			<aside class="rail">
				<div class="rail-head">
					<h2 class="t-label-l mono">{st.title}</h2>
					<p class="t-body-s muted">{visible.length} of {st.slideCount} slides unlocked</p>
				</div>
				{@render list()}
			</aside>

			<section class="main">
				<div class="titlebar">
					<h1 class="t-label-l mono">{st.title}</h1>
					<Badge tone="live" dot>Live</Badge>
				</div>

				{#if answerNow}
					<p class="banner answer" role="status">
						<strong>Answer now</strong><span>Your teacher started this exercise.</span>
					</p>
				{/if}

				{#if isExercise && slide && slide.kind === 'exercise'}
					{#key `${st.deckVersion}:${current}`}
						<ExerciseSlide {slide} onsubmit={submit} />
					{/key}
				{:else}
					<SlideView html={slide?.html ?? null} />
					{#if viewer?.slideError}<p class="err" role="alert">{viewer.slideError}</p>{/if}
				{/if}

				<nav class="nav" aria-label="Slides">
					<Button variant="secondary" size="l" disabled={!hasPrev} onclick={() => viewer?.step(-1)}>
						{#snippet icon()}<Icon name="arrow-left" />{/snippet}
						<span class="lbl">Previous</span>
					</Button>
					<span class="pos t-label-m">
						Slide {current}{onNewest ? ' · newest' : ` of ${newest}`}
					</span>
					<Button variant="secondary" size="l" disabled={!hasNext} onclick={() => viewer?.step(1)}>
						<span class="lbl">Next</span>
						{#snippet icon()}<Icon name="arrow-right" />{/snippet}
					</Button>
				</nav>

				{#if onNewest && lockedNumber}
					<div class="note">
						<Icon name="eye" size={22} />
						<div>
							<p class="t-label-m">
								{afterDashboard ? 'Look up — your teacher is still presenting' : `Look up — slide ${lockedNumber} is on the projector`}
							</p>
							<p class="t-body-m muted">It unlocks here as soon as your teacher moves on.</p>
						</div>
					</div>
				{/if}

				<div class="mobile-list">{@render list()}</div>
			</section>
		</div>
	</div>
{/if}

{#snippet list()}
	<h2 class="t-eyebrow list-title">Slides</h2>
	<ol class="slides">
		{#each visible as i (i)}
			<li>
				<button class="item" class:active={i === current} aria-current={i === current ? 'true' : undefined} onclick={() => viewer?.goTo(i)}>
					<span class="num mono">{i}</span>
					<span class="ttl">{titleOf(i)}</span>
					{#if st?.kinds[i - 1] === 'exercise'}<Badge tone="info">Exercise</Badge>{/if}
				</button>
			</li>
		{/each}
		{#if lockedNumber}
			<li class="item locked" aria-label="Slide {lockedNumber}, locked">
				<span class="num mono">{lockedNumber}</span>
				<span class="ttl">{afterDashboard ? 'Coming up' : 'On the projector now'}</span>
				<Icon name="lock" size={18} />
			</li>
		{/if}
	</ol>
{/snippet}

<style>
	.mono {
		font-family: var(--font-mono);
	}
	.muted {
		color: var(--color-text-muted);
	}
	.screen {
		min-height: 100vh;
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
	.banner {
		margin: 0 var(--space-5);
		padding: var(--space-3) var(--space-4);
		border-radius: var(--radius-md);
		font: 400 14px/20px var(--font-sans);
	}
	.banner.offline {
		background: var(--color-bg-subtle);
		color: var(--color-text-secondary);
	}
	.banner.answer {
		display: flex;
		flex-wrap: wrap;
		gap: var(--space-3);
		margin: 0;
		background: var(--color-bg-live);
		color: var(--color-text-live);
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
	.titlebar {
		display: flex;
		align-items: center;
		justify-content: space-between;
		gap: var(--space-3);
	}
	.nav {
		display: grid;
		grid-template-columns: auto 1fr auto;
		align-items: center;
		gap: var(--space-3);
	}
	.pos {
		text-align: center;
		color: var(--color-text-secondary);
	}
	.lbl {
		display: none;
	}
	.note {
		display: flex;
		gap: var(--space-3);
		padding: var(--space-4) var(--space-5);
		border-radius: var(--radius-lg);
		background: var(--color-bg-subtle);
	}
	.err {
		color: var(--color-text-danger);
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
		text-align: left;
		cursor: pointer;
	}
	.item.active {
		background: var(--color-bg-selected);
		color: var(--color-text-action);
	}
	.item.locked {
		color: var(--color-text-subtle);
		cursor: default;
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
		.titlebar,
		.mobile-list {
			display: none;
		}
		.nav {
			grid-template-columns: 1fr;
			grid-auto-flow: column;
			grid-template-columns: auto auto auto;
			justify-content: center;
		}
		.lbl {
			display: inline;
		}
	}
</style>
