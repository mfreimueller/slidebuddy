<script lang="ts">
	import { goto } from '$app/navigation';
	import { page } from '$app/state';
	import { onMount } from 'svelte';
	import { api } from '#lib/api.js';
	import { errorText, formatTime, t } from '#lib/i18n/index.svelte.js';
	import { copyText, formatCode, joinLink, moodleLine, studentHost } from '#lib/codes.js';
	import Badge from '#lib/components/Badge.svelte';
	import Button from '#lib/components/Button.svelte';
	import Dialog from '#lib/components/Dialog.svelte';
	import LiveCurrentToggle from '#lib/components/course/LiveCurrentToggle.svelte';
	import NameSigninToggle from '#lib/components/course/NameSigninToggle.svelte';
	import Icon from '#lib/components/Icon.svelte';
	import PageHeader from '#lib/components/PageHeader.svelte';
	import StageSlide from '#lib/components/StageSlide.svelte';
	import OpenAnswerList from '#lib/components/OpenAnswerList.svelte';
	import TextAnswerList from '#lib/components/TextAnswerList.svelte';
	import { nav } from '#lib/nav.svelte.js';
	import { LivePresentation } from '#lib/presentation.svelte.js';
	import { onlineCount, onlyOpenExercises, slideTitle, visibilityHint } from '#lib/presenting.js';
	import type { EndPresentationResponse, ParticipantView } from '#lib/types.js';

	const live = new LivePresentation(Number(page.params.id));
	const ps = $derived(live.state);
	const deck = $derived(live.deck);

	onMount(() => live.start());

	// A course presentation belongs under "Courses" in the sidebar.
	$effect(() => {
		nav.section = ps?.course ? '/courses' : null;
		return () => (nav.section = null);
	});

	const current = $derived(deck && ps ? deck.slides[ps.currentSlide - 1] : undefined);
	const people = $derived((ps?.participants ?? []).filter((p) => !p.kicked));
	const online = $derived(onlineCount(people));

	const exerciseSlides = $derived(
		(deck?.slides ?? [])
			.filter((s) => s.kind === 'exercise')
			.map((s, i) => ({
				index: s.index,
				n: i + 1,
				title: slideTitle(s.html, t.common.exerciseSlide(s.index)),
				count: s.exercises.length,
				nothingToReveal: onlyOpenExercises(s.exercises)
			}))
	);

	// ---- presenter window ----
	function openPresenter() {
		// A named window is reused, so a second click focuses the one that is already open.
		window.open(`/presentations/${live.id}/present`, `slidebuddy-presenter-${live.id}`, 'popup=no')?.focus();
	}

	// ---- participants ----
	const SHOWN = 7;
	let showAll = $state(false);
	const shownPeople = $derived(showAll ? people : people.slice(0, SHOWN));
	let kickTarget = $state<ParticipantView | null>(null);
	let kickOpen = $state(false);
	function askKick(p: ParticipantView) {
		kickTarget = p;
		kickOpen = true;
	}
	async function confirmKick() {
		if (kickTarget) await live.kick(kickTarget.id);
		kickOpen = false;
	}

	// ---- end ----
	const liveSince = (iso: string) => formatTime(iso);

	type ReviewChoice = 'current' | 'all' | 'none';
	let endOpen = $state(false);
	let choice = $state<ReviewChoice>('current');
	let ending = $state(false);
	let endError = $state<string | null>(null);
	let resultOpen = $state(false);
	let result = $state<{ code: string; maxSlide: number; title: string } | null>(null);
	let copied = $state(false);

	async function endPresentation() {
		if (!ps) return;
		ending = true;
		endError = null;
		const title = ps.title;
		const courseId = ps.course?.id ?? null;
		// Stop polling first: the 404 after ending must not bounce us away from the result dialog.
		live.stop();
		try {
			const res = await api<EndPresentationResponse>(`/teacher/presentations/${live.id}/end`, {
				method: 'POST',
				// Course presentations unlock slides in the course instead of creating a review code.
				body: { review: courseId ? 'none' : choice }
			});
			endOpen = false;
			if (res.reviewCode && !courseId) {
				result = { ...res.reviewCode, title };
				resultOpen = true;
			} else {
				await goto(courseId ? `/courses/${encodeURIComponent(courseId)}` : '/decks');
			}
		} catch (e) {
			endError = errorText(e, t.control.endFailed);
			live.start();
		} finally {
			ending = false;
		}
	}

	// The presentation is gone; closing the result dialog (Escape, backdrop) leads back to the decks.
	$effect(() => {
		if (result && !resultOpen) void goto('/decks');
	});

	async function copyForMoodle() {
		if (!result) return;
		copied = await copyText(moodleLine(result.title, result.code));
		if (copied) setTimeout(() => (copied = false), 2000);
	}

	const options = $derived([
		{ value: 'current' as const, title: t.control.optCurrentTitle, text: t.control.optCurrentText(ps?.currentSlide ?? 1) },
		{ value: 'all' as const, title: t.control.optAllTitle, text: t.control.optAllText },
		{ value: 'none' as const, title: t.control.optNoneTitle, text: t.control.optNoneText }
	]);
</script>

<svelte:head><title>{t.common.pageTitle(ps?.title ?? t.control.fallbackTitle)}</title></svelte:head>

{#if ps}
	<PageHeader title={ps.title} subtitle="{t.control.liveSince(liveSince(ps.startedAt))} · {ps.course ? t.control.studentsOpen(ps.course.name) : t.control.studentsJoinWith(formatCode(ps.liveCode))}">
		{#snippet actions()}
			<Badge tone="live" dot>{t.control.live}</Badge>
			<Button variant="secondary" onclick={openPresenter}>
				{t.control.openPresenter}
				{#snippet icon()}<Icon name="eye" size={18} />{/snippet}
			</Button>
			<Button variant="danger" onclick={() => ((endError = null), (endOpen = true))}>{t.control.end}</Button>
		{/snippet}
	</PageHeader>

	{#if live.error}<p class="notice" role="alert">{live.error}</p>{/if}

	<div class="grid">
		<div class="main">
			<section class="card">
				<h2 class="t-h3">{t.control.projectorTitle}</h2>
				<p class="t-body-s muted">{t.control.projectorHint}</p>
				<div class="projector">
					<div class="thumb">
						{#if deck}<StageSlide {deck} state={ps} slide={ps.currentSlide} thumbnail />{:else}<div class="thumb-empty">{t.common.loading}</div>{/if}
					</div>
					<div class="side">
						<p class="t-eyebrow muted">{t.control.slideOf(ps.currentSlide, ps.slideCount)}</p>
						<h3 class="t-h2">{current ? (current.kind === 'dashboard' ? t.control.resultsTitle : slideTitle(current.html, t.common.slide(current.index))) : '…'}</h3>
						<p class="hint t-body-m">
							<Icon name="lock" size={20} />
							<span>{visibilityHint(ps, current?.kind)}</span>
						</p>
						<div class="nav">
							<Button variant="secondary" size="l" disabled={live.busy || ps.currentSlide <= 1} onclick={live.previous}>
								{#snippet icon()}<Icon name="arrow-left" size={18} />{/snippet}
								{t.control.previous}
							</Button>
							<Button size="l" disabled={live.busy || ps.currentSlide >= ps.slideCount} onclick={live.next}>
								{t.control.next}
								{#snippet icon()}<Icon name="arrow-right" size={18} />{/snippet}
							</Button>
						</div>
					</div>
				</div>
			</section>

			<section class="card">
				<h2 class="t-h3">{t.control.exerciseSlidesTitle}</h2>
				<p class="t-body-s muted">{t.control.exerciseSlidesHint}</p>
				{#if exerciseSlides.length === 0}
					<p class="t-body-m muted">{t.control.noExerciseSlides}</p>
				{:else}
					<ul class="exercises">
						{#each exerciseSlides as ex (ex.index)}
							{@const run = live.run(ex.index)}
							{@const here = ps.currentSlide === ex.index}
							<li class="ex">
								<span class="num" aria-hidden="true">{ex.n}</span>
								<div class="ex-info">
									<h3 class="t-label-m">{ex.title}</h3>
									<p class="t-body-s muted">
										{t.control.exerciseMeta(ex.index, t.common.exercises(ex.count))}{#if run}{t.control.answered(run.answeredBy, Math.max(online, run.answeredBy))}{/if}
									</p>
								</div>
								<div class="ex-actions">
									{#if !run}
										{#if here}
											<Button variant="secondary" disabled={live.busy} onclick={() => live.startExercise(ex.index)}>{t.control.start}</Button>
										{:else}
											<Button variant="ghost" disabled={live.busy} onclick={() => live.goto(ex.index)}>{t.control.goToSlide}</Button>
										{/if}
									{:else if run.phase === 'open'}
										<Badge tone="live" dot>{t.control.open}</Badge>
										<Button variant="secondary" disabled={live.busy} onclick={() => live.closeExercise(ex.index)}>{t.control.close}</Button>
									{:else}
										<Badge tone={run.phase === 'revealed' ? 'correct' : 'neutral'}>{run.phase === 'revealed' ? t.control.revealedBadge : t.control.closedBadge}</Badge>
										{#if run.phase === 'closed' && !ex.nothingToReveal}
											<Button variant="secondary" disabled={live.busy} onclick={() => live.revealExercise(ex.index)}>{t.control.reveal}</Button>
										{/if}
										<Button variant="ghost" disabled={live.busy} onclick={() => live.goto(ex.index + 1)}>{t.control.showResults}</Button>
									{/if}
								</div>
							</li>
						{/each}
					</ul>
				{/if}
			</section>

			{#if deck}<TextAnswerList {deck} state={ps} />{/if}
			{#if deck}<OpenAnswerList presentationId={live.id} {deck} {ps} />{/if}
		</div>

		<div class="rail">
			{#if ps.course}
				<section class="card">
					<div class="row">
						<h2 class="t-h3">{t.control.howJoin}</h2>
						<Badge tone="live" dot>{t.control.joiningOpen}</Badge>
					</div>
					<p class="t-body-l"><strong>{t.present.joinPrefix} {ps.course.name}</strong></p>
					<p class="t-body-s muted">{t.control.noCodeNeeded(studentHost())}</p>
				</section>
			{:else}
				<section class="card">
					<div class="row">
						<h2 class="t-h3">{t.control.joinCode}</h2>
						{#if ps.joinLocked}
							<Badge tone="neutral">{t.control.joiningClosed}</Badge>
						{:else}
							<Badge tone="live" dot>{t.control.joiningOpen}</Badge>
						{/if}
					</div>
					<p class="t-code-display code">{formatCode(ps.liveCode)}</p>
					<p class="t-body-s muted">{t.control.joinCodeHint(studentHost())}</p>
					<p class="t-body-s"><a href={joinLink(ps.liveCode)} target="_blank" rel="noreferrer">{joinLink(ps.liveCode)}</a></p>
					<Button variant="secondary" disabled={live.busy} onclick={() => live.setJoinLocked(!ps.joinLocked)}>
						{ps.joinLocked ? t.control.unlockJoining : t.control.lockJoining}
					</Button>
					<p class="t-body-s muted">{t.control.lockHint}</p>
				</section>
			{/if}

			{#if ps.course}
				<section class="card">
					<NameSigninToggle courseId={ps.course.id} plain />
					<LiveCurrentToggle courseId={ps.course.id} plain />
				</section>
			{/if}

			<section class="card">
				<h2 class="t-h3">{t.control.connected}</h2>
				<p class="t-body-s muted">{t.control.onlineJoined(online, people.length)}</p>
				{#if people.length === 0}
					<p class="t-body-m muted">{t.control.nobody}</p>
				{:else}
					<ul class="people">
						{#each shownPeople as p (p.id)}
							<li class="person">
								<span class="dot" class:on={p.online} aria-hidden="true"></span>
								<span class="name">{p.name}<span class="sr">, {p.online ? t.control.online : t.control.offline}</span></span>
								<button class="kick" onclick={() => askKick(p)} aria-label={t.control.removeName(p.name)} title={t.control.removeName(p.name)}>
									<Icon name="x" size={16} />
								</button>
							</li>
						{/each}
					</ul>
					{#if people.length > SHOWN}
						<button class="more" onclick={() => (showAll = !showAll)}>{showAll ? t.control.showFewer : t.control.more(people.length - SHOWN)}</button>
					{/if}
				{/if}
				<p class="t-body-s muted">{t.control.namesNote}</p>
			</section>
		</div>
	</div>
{:else if live.error}
	<p class="notice" role="alert">{live.error}</p>
{:else}
	<p class="t-body-m muted">{t.common.loading}</p>
{/if}

<Dialog bind:open={kickOpen} title={t.control.kickTitle(kickTarget?.name ?? t.control.kickFallbackName)} width={440}>
	<p class="t-body-m">{t.control.kickText}</p>
	<div class="dialog-actions">
		<Button variant="ghost" onclick={() => (kickOpen = false)}>{t.common.cancel}</Button>
		<Button variant="danger" onclick={confirmKick}>{t.control.kickConfirm}</Button>
	</div>
</Dialog>

<Dialog bind:open={endOpen} title={t.control.endTitle} width={520}>
	{#if ps?.course}
		<p class="t-body-m">{t.control.endCourseText(ps.currentSlide, ps.title, ps.course.name)}</p>
	{:else}
	<p class="t-body-m">{t.control.endPlainText}</p>
	<fieldset>
		<legend class="t-eyebrow muted">{t.control.reviewLegend}</legend>
		{#each options as o}
			<label class="option" class:selected={choice === o.value}>
				<input type="radio" name="review" value={o.value} bind:group={choice} />
				<span>
					<strong class="t-label-m">{o.title}</strong>
					<span class="t-body-s muted">{o.text}</span>
				</span>
			</label>
		{/each}
	</fieldset>
	<p class="t-body-s muted">{t.control.reviewExercisesHint}</p>
	{/if}
	{#if endError}<p class="notice" role="alert">{endError}</p>{/if}
	<div class="dialog-actions">
		<Button variant="ghost" onclick={() => (endOpen = false)}>{t.common.cancel}</Button>
		<Button variant="danger" loading={ending} onclick={endPresentation}>{t.control.end}</Button>
	</div>
</Dialog>

<Dialog bind:open={resultOpen} title={t.control.endedTitle} width={520}>
	{#if result}
		<p class="t-body-m">{t.control.endedText(result.maxSlide, result.title)}</p>
		<div class="result">
			<div>
				<p class="t-code-display result-code">{formatCode(result.code)}</p>
				<p class="t-code-m muted">{studentHost()}/?code={result.code}</p>
			</div>
			<Button onclick={copyForMoodle}>{copied ? t.common.copied : t.courseCode.copyForMoodle}</Button>
		</div>
		<p class="t-body-s muted">{t.control.endedNote}</p>
	{/if}
	<div class="dialog-actions">
		<Button variant="secondary" onclick={() => goto('/decks')}>{t.control.backToDecks}</Button>
	</div>
</Dialog>

<style>
	.muted {
		color: var(--color-text-muted);
	}
	.notice {
		margin-bottom: var(--space-4);
		padding: var(--space-3) var(--space-4);
		border-radius: var(--radius-md);
		background: var(--color-bg-incorrect);
		color: var(--color-text-danger);
	}
	.grid {
		display: grid;
		grid-template-columns: minmax(0, 1fr) 330px;
		gap: var(--space-6);
		align-items: start;
	}
	.main,
	.rail {
		display: flex;
		flex-direction: column;
		gap: var(--space-5);
		min-width: 0;
	}
	.card {
		display: flex;
		flex-direction: column;
		gap: var(--space-3);
		padding: var(--space-6);
		border: var(--border-width-thin) solid var(--color-border-default);
		border-radius: var(--radius-lg);
		background: var(--color-bg-surface);
	}
	.row {
		display: flex;
		align-items: center;
		justify-content: space-between;
		gap: var(--space-2);
	}
	.projector {
		display: grid;
		grid-template-columns: minmax(0, 1fr) minmax(0, 1fr);
		gap: var(--space-6);
		margin-top: var(--space-2);
	}
	.thumb {
		overflow: hidden;
		border: var(--border-width-thin) solid var(--color-border-default);
		border-radius: var(--radius-md);
	}
	.thumb-empty {
		display: grid;
		place-items: center;
		aspect-ratio: 16 / 9;
		color: var(--color-text-muted);
	}
	.side {
		display: flex;
		flex-direction: column;
		gap: var(--space-3);
	}
	.hint {
		display: flex;
		align-items: flex-start;
		gap: var(--space-2);
		color: var(--color-text-secondary);
	}
	.nav {
		display: flex;
		flex-wrap: wrap;
		gap: var(--space-3);
		margin-top: auto;
	}
	.exercises,
	.people {
		display: flex;
		flex-direction: column;
		gap: var(--space-2);
		margin: 0;
		padding: 0;
		list-style: none;
	}
	.ex {
		display: flex;
		align-items: center;
		gap: var(--space-4);
		padding: var(--space-3) var(--space-4);
		border: var(--border-width-default) solid var(--color-border-default);
		border-radius: var(--radius-lg);
	}
	.num {
		display: grid;
		place-items: center;
		flex-shrink: 0;
		width: 32px;
		height: 32px;
		border-radius: var(--radius-full);
		background: var(--color-bg-subtle);
		font-weight: 700;
	}
	.ex-info {
		flex: 1;
		min-width: 0;
	}
	.ex-actions {
		display: flex;
		align-items: center;
		gap: var(--space-2);
		flex-wrap: wrap;
		justify-content: flex-end;
	}
	.code {
		color: var(--color-text-primary);
		font-size: 44px;
		line-height: 52px;
	}
	.person {
		display: flex;
		align-items: center;
		gap: var(--space-3);
		padding: 8px 12px;
		border-radius: var(--radius-md);
		background: var(--color-bg-subtle);
	}
	.name {
		flex: 1;
		min-width: 0;
		overflow-wrap: anywhere;
	}
	.sr {
		position: absolute;
		width: 1px;
		height: 1px;
		overflow: hidden;
		clip-path: inset(50%);
	}
	.dot {
		width: 10px;
		height: 10px;
		border-radius: var(--radius-full);
		background: var(--color-status-offline);
	}
	.dot.on {
		background: var(--color-status-online);
	}
	.kick {
		display: grid;
		place-items: center;
		width: 28px;
		height: 28px;
		padding: 0;
		border: 0;
		border-radius: var(--radius-sm);
		background: none;
		color: var(--color-text-muted);
		cursor: pointer;
	}
	.kick:hover {
		background: var(--color-bg-surface);
	}
	.more {
		align-self: flex-start;
		padding: 0;
		border: 0;
		background: none;
		color: var(--color-text-action);
		font: 600 14px/20px var(--font-sans);
		cursor: pointer;
	}
	a {
		color: var(--color-text-action);
		overflow-wrap: anywhere;
	}
	.dialog-actions {
		display: flex;
		justify-content: flex-end;
		gap: var(--space-3);
	}
	fieldset {
		display: flex;
		flex-direction: column;
		gap: var(--space-2);
		margin: 0;
		padding: 0;
		border: 0;
	}
	legend {
		margin-bottom: var(--space-2);
		padding: 0;
	}
	.option {
		display: flex;
		align-items: flex-start;
		gap: var(--space-3);
		padding: var(--space-3) var(--space-4);
		border: var(--border-width-default) solid var(--color-border-default);
		border-radius: var(--radius-md);
		cursor: pointer;
	}
	.option.selected {
		border-color: var(--color-border-selected);
		background: var(--color-bg-selected);
	}
	.option input {
		margin-top: 4px;
		accent-color: var(--color-bg-primary);
	}
	.option span {
		display: flex;
		flex-direction: column;
	}
	.result {
		display: flex;
		align-items: center;
		justify-content: space-between;
		gap: var(--space-4);
		padding: var(--space-5);
		border-radius: var(--radius-lg);
		background: var(--color-bg-page);
	}
	.result-code {
		font-size: 44px;
		line-height: 52px;
	}
	@media (max-width: 1100px) {
		.grid {
			grid-template-columns: minmax(0, 1fr);
		}
		.projector {
			grid-template-columns: minmax(0, 1fr);
		}
	}
</style>
