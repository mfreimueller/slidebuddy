<script lang="ts">
	import { withApiOriginCss } from '#lib/assets.js';
	import { deckStyleElement } from '#lib/deckStyle.js';
	import { goto } from '$app/navigation';
	import { resolve } from '$app/paths';
	import { page } from '$app/state';
	import { onMount } from 'svelte';
	import AccessRevoked from '#lib/components/AccessRevoked.svelte';
	import Badge from '#lib/components/Badge.svelte';
	import Button from '#lib/components/Button.svelte';
	import ExerciseSlide from '#lib/components/ExerciseSlide.svelte';
	import Icon from '#lib/components/Icon.svelte';
	import NewSlideNotice from '#lib/components/NewSlideNotice.svelte';
	import SlideRail from '#lib/components/SlideRail.svelte';
	import { rail } from '#lib/rail.svelte.js';
	import SlideStage from '#lib/components/SlideStage.svelte';
	import SlideView from '#lib/components/SlideView.svelte';
	import TopBar from '#lib/components/TopBar.svelte';
	import { t } from '#lib/i18n/index.svelte.js';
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
	// The projector slide is locked only when the student cannot see it (a visible one needs no note).
	const lockedNumber = $derived(st && !visible.includes(st.projectorSlide) ? st.projectorSlide : null);
	// On a results (dashboard) slide, which students never see, the projector number is not shown.
	const afterDashboard = $derived(!!st && !!lockedNumber && st.kinds[lockedNumber - 1] === 'dashboard');
	const onNewest = $derived(current === newest);

	function onKey(e: KeyboardEvent) {
		const t = e.target as HTMLElement | null;
		if (t && (t.tagName === 'INPUT' || t.tagName === 'TEXTAREA' || t.isContentEditable)) return;
		// A tablist (the Parsons solution toggle) uses the arrow keys itself.
		if (t?.closest('[role="tablist"]')) return;
		if (e.key === 'ArrowLeft') viewer?.step(-1);
		else if (e.key === 'ArrowRight') viewer?.step(1);
	}

	function titleOf(i: number): string {
		const title = slideTitle(viewer?.slide(i)?.html);
		return title ?? t.common.slideN(i);
	}

	async function submit(answers: { exerciseId: string; payload: AnswerPayload }[]) {
		return viewer!.submit(current, answers);
	}

	function joinAnother() {
		void goto(resolve('/'));
	}
</script>

<svelte:window onkeydown={onKey} />
<svelte:head>
	<title>{st?.title ?? t.live.pageTitle} · SlideBuddy</title>
	{#if viewer?.css}
		{@html deckStyleElement(withApiOriginCss(viewer.css))}
	{/if}
</svelte:head>

{#if viewer?.problem === 'revoked'}
	<AccessRevoked name={joined?.name} />
{:else if viewer?.problem}
	<div class="screen">
		<TopBar />
		<main class="over">
			<div class="seal"><Icon name={viewer.problem === 'ended' ? 'check' : 'x'} size={56} /></div>
			{#if viewer.problem === 'ended'}
				<h1 class="t-h1">{t.live.endedHeading}</h1>
				<p class="t-body-l">
					{lastTitle ? t.live.endedLeadTitled(lastTitle) : t.live.endedLead}
				</p>
			{:else}
				<h1 class="t-h1">{t.live.removedHeading}</h1>
				<p class="t-body-l">{t.live.removedLead}</p>
			{/if}
			<Button variant="secondary" size="l" block onclick={joinAnother}>{t.live.joinAnother}</Button>
		</main>
	</div>
{:else if !st}
	<TopBar name={joined?.name} />
	<main class="boot" aria-busy="true">
		{#if viewer?.offline}<p class="banner offline" role="status">{t.live.reconnecting}</p>{:else}<p>{t.common.loading}</p>{/if}
	</main>
{:else}
	<div class="viewer">
		<TopBar name={joined?.name} />
		{#if viewer?.offline}<p class="banner offline" role="status">{t.live.reconnecting}</p>{/if}
		<div class="layout" class:rail-collapsed={rail.collapsed}>
			<SlideRail {current}>
				{#snippet head()}
					<h2 class="t-label-l mono">{st.title}</h2>
					<p class="t-body-s muted">{t.live.unlocked(visible.length, st.slideCount)}</p>
				{/snippet}
				{@render list()}
			</SlideRail>

			<section class="main">
				<div class="titlebar">
					<h1 class="t-label-l mono">{st.title}</h1>
					<Badge tone="live" dot>{t.common.live}</Badge>
				</div>

				<SlideStage
					fit={isExercise && slide?.kind === 'exercise' ? 'scroll' : 'slide'}
					{hasPrev}
					{hasNext}
					onprev={() => viewer?.step(-1)}
					onnext={() => viewer?.step(1)}
					position={onNewest ? t.live.positionNewest(current) : t.live.position(current, newest)}
				>
					{#snippet notice(fs)}
						<!-- Always in the DOM, so screen readers announce the notice when it appears. -->
						<div class="notice-region" role="status">
						{#if viewer?.notice}
							{@const n = viewer.notice}
							<NewSlideNotice newest={n.newest} current={n.current} {fs} ongo={() => viewer?.goToNewest()} ondismiss={() => viewer?.dismiss()} />
						{/if}
						</div>
					{/snippet}
					{#snippet banner()}
						{#if answerNow}
							<p class="banner answer" role="status">
								<strong>{t.live.answerNow}</strong><span>{t.live.answerNowLead}</span>
							</p>
						{/if}
					{/snippet}
					{#if isExercise && slide && slide.kind === 'exercise'}
						{#key `${st.deckVersion}:${current}`}
							<ExerciseSlide {slide} onsubmit={submit} />
						{/key}
					{:else}
						<SlideView html={slide?.html ?? null} />
						{#if viewer?.slideError}<p class="err" role="alert">{viewer.slideError}</p>{/if}
					{/if}
				</SlideStage>

				{#if onNewest && lockedNumber}
					<div class="note">
						<Icon name="eye" size={22} />
						<div>
							<p class="t-label-m">
								{afterDashboard ? t.live.lookUpPresenting : t.live.lookUpProjector(lockedNumber)}
							</p>
							<p class="t-body-m muted">{t.live.unlocksSoon}</p>
						</div>
					</div>
				{/if}

				<div class="mobile-list">{@render list()}</div>
			</section>
		</div>
	</div>
{/if}

{#snippet list()}
	<h2 class="t-eyebrow list-title">{t.common.slides}</h2>
	<ol class="slides">
		{#each visible as i (i)}
			<li>
				<button class="item" class:active={i === current} aria-current={i === current ? 'true' : undefined} onclick={() => viewer?.goTo(i)}>
					<span class="num mono">{i}</span>
					<span class="ttl">{titleOf(i)}</span>
					{#if st?.kinds[i - 1] === 'exercise'}<Badge tone="info">{t.live.exercise}</Badge>{/if}
				</button>
			</li>
		{/each}
		{#if lockedNumber}
			<li class="item locked" aria-label={t.live.lockedSlide(lockedNumber)}>
				<span class="num mono">{lockedNumber}</span>
				<span class="ttl">{afterDashboard ? t.live.comingUp : t.live.onProjector}</span>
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
	.main {
		display: flex;
		flex-direction: column;
		gap: var(--space-5);
		/* Keeps clear of the fixed new-slide notice (--notice-h is 0px without one). */
		padding: 0 var(--space-5) calc(var(--space-8) + var(--notice-h, 0px));
	}
	/* Out of flow: empty it must not add a gap to the stage. */
	.notice-region {
		position: absolute;
	}
	.titlebar {
		display: flex;
		align-items: center;
		justify-content: space-between;
		gap: var(--space-3);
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
		.titlebar,
		.mobile-list {
			display: none;
		}
	}
</style>
