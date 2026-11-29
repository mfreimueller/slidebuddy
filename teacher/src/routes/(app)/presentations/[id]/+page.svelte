<script lang="ts">
	import { goto } from '$app/navigation';
	import { page } from '$app/state';
	import { onMount } from 'svelte';
	import { api, ApiError } from '#lib/api.js';
	import { copyText, formatCode, joinLink, moodleLine, studentHost } from '#lib/codes.js';
	import Badge from '#lib/components/Badge.svelte';
	import Button from '#lib/components/Button.svelte';
	import Dialog from '#lib/components/Dialog.svelte';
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
				title: slideTitle(s.html, `Exercise slide ${s.index}`),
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
	const liveSince = (iso: string) => new Date(iso).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });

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
			endError = e instanceof ApiError ? e.message : 'Could not end the presentation.';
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
		{ value: 'current' as const, title: 'Up to the current slide', text: `Slides 1–${ps?.currentSlide ?? 1}. Exercise and results slides stay hidden.` },
		{ value: 'all' as const, title: 'Whole deck', text: 'All slides. Exercise and results slides stay hidden.' },
		{ value: 'none' as const, title: 'No review code', text: 'Students keep nothing after class.' }
	]);
</script>

<svelte:head><title>{ps?.title ?? 'Presentation'} · SlideBuddy</title></svelte:head>

{#if ps}
	<PageHeader title={ps.title} subtitle="Live since {liveSince(ps.startedAt)} · {ps.course ? `students open SlideBuddy → ${ps.course.name}` : `students join with ${formatCode(ps.liveCode)}`}">
		{#snippet actions()}
			<Badge tone="live" dot>Live</Badge>
			<Button variant="secondary" onclick={openPresenter}>
				Open presenter view
				{#snippet icon()}<Icon name="eye" size={18} />{/snippet}
			</Button>
			<Button variant="danger" onclick={() => ((endError = null), (endOpen = true))}>End presentation</Button>
		{/snippet}
	</PageHeader>

	{#if live.error}<p class="notice" role="alert">{live.error}</p>{/if}

	<div class="grid">
		<div class="main">
			<section class="card">
				<h2 class="t-h3">Now on the projector</h2>
				<p class="t-body-s muted">Use ← → in the presenter view, or the buttons here.</p>
				<div class="projector">
					<div class="thumb">
						{#if deck}<StageSlide {deck} state={ps} slide={ps.currentSlide} thumbnail />{:else}<div class="thumb-empty">Loading…</div>{/if}
					</div>
					<div class="side">
						<p class="t-eyebrow muted">Slide {ps.currentSlide} of {ps.slideCount}</p>
						<h3 class="t-h2">{current ? (current.kind === 'dashboard' ? 'Results' : slideTitle(current.html, `Slide ${current.index}`)) : '…'}</h3>
						<p class="hint t-body-m">
							<Icon name="lock" size={20} />
							<span>{visibilityHint(ps, current?.kind)}</span>
						</p>
						<div class="nav">
							<Button variant="secondary" size="l" disabled={live.busy || ps.currentSlide <= 1} onclick={live.previous}>
								{#snippet icon()}<Icon name="arrow-left" size={18} />{/snippet}
								Previous
							</Button>
							<Button size="l" disabled={live.busy || ps.currentSlide >= ps.slideCount} onclick={live.next}>
								Next slide
								{#snippet icon()}<Icon name="arrow-right" size={18} />{/snippet}
							</Button>
						</div>
					</div>
				</div>
			</section>

			<section class="card">
				<h2 class="t-h3">Exercise slides</h2>
				<p class="t-body-s muted">Students are pulled onto an exercise slide when you start it. Results show on the next slide.</p>
				{#if exerciseSlides.length === 0}
					<p class="t-body-m muted">This deck has no exercise slides.</p>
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
										Slide {ex.index} · {ex.count} {ex.count === 1 ? 'exercise' : 'exercises'}{#if run} · {run.answeredBy} of {Math.max(online, run.answeredBy)} answered{/if}
									</p>
								</div>
								<div class="ex-actions">
									{#if !run}
										{#if here}
											<Button variant="secondary" disabled={live.busy} onclick={() => live.startExercise(ex.index)}>Start</Button>
										{:else}
											<Button variant="ghost" disabled={live.busy} onclick={() => live.goto(ex.index)}>Go to slide</Button>
										{/if}
									{:else if run.phase === 'open'}
										<Badge tone="live" dot>Open</Badge>
										<Button variant="secondary" disabled={live.busy} onclick={() => live.closeExercise(ex.index)}>Close</Button>
									{:else}
										<Badge tone={run.phase === 'revealed' ? 'correct' : 'neutral'}>{run.phase === 'revealed' ? 'Revealed' : 'Closed'}</Badge>
										{#if run.phase === 'closed' && !ex.nothingToReveal}
											<Button variant="secondary" disabled={live.busy} onclick={() => live.revealExercise(ex.index)}>Reveal</Button>
										{/if}
										<Button variant="ghost" disabled={live.busy} onclick={() => live.goto(ex.index + 1)}>Show results</Button>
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
						<h2 class="t-h3">How students join</h2>
						<Badge tone="live" dot>Joining open</Badge>
					</div>
					<p class="t-body-l"><strong>Students: open SlideBuddy → {ps.course.name}</strong></p>
					<p class="t-body-s muted">
						No code needed: students are signed in with their school email and see this course on {studentHost()}.
					</p>
				</section>
			{:else}
				<section class="card">
					<div class="row">
						<h2 class="t-h3">Join code</h2>
						<Badge tone="live" dot>Joining open</Badge>
					</div>
					<p class="t-code-display code">{formatCode(ps.liveCode)}</p>
					<p class="t-body-s muted">
						Shown on the title slide with a QR code. Students on a PC open {studentHost()} and type it in.
					</p>
					<p class="t-body-s"><a href={joinLink(ps.liveCode)} target="_blank" rel="noreferrer">{joinLink(ps.liveCode)}</a></p>
				</section>
			{/if}

			<section class="card">
				<h2 class="t-h3">Connected</h2>
				<p class="t-body-s muted">{online} online · {people.length} joined</p>
				{#if people.length === 0}
					<p class="t-body-m muted">Nobody has joined yet.</p>
				{:else}
					<ul class="people">
						{#each shownPeople as p (p.id)}
							<li class="person">
								<span class="dot" class:on={p.online} aria-hidden="true"></span>
								<span class="name">{p.name}<span class="sr">, {p.online ? 'online' : 'offline'}</span></span>
								<button class="kick" onclick={() => askKick(p)} aria-label="Remove {p.name}" title="Remove {p.name}">
									<Icon name="x" size={16} />
								</button>
							</li>
						{/each}
					</ul>
					{#if people.length > SHOWN}
						<button class="more" onclick={() => (showAll = !showAll)}>{showAll ? 'Show fewer' : `+ ${people.length - SHOWN} more`}</button>
					{/if}
				{/if}
				<p class="t-body-s muted">Full names appear only here. The presenter view shows initials.</p>
			</section>
		</div>
	</div>
{:else if live.error}
	<p class="notice" role="alert">{live.error}</p>
{:else}
	<p class="t-body-m muted">Loading…</p>
{/if}

<Dialog bind:open={kickOpen} title="Remove {kickTarget?.name ?? 'student'}?" width={440}>
	<p class="t-body-m">They are disconnected and cannot rejoin this presentation with the same device.</p>
	<div class="dialog-actions">
		<Button variant="ghost" onclick={() => (kickOpen = false)}>Cancel</Button>
		<Button variant="danger" onclick={confirmKick}>Remove</Button>
	</div>
</Dialog>

<Dialog bind:open={endOpen} title="End presentation?" width={520}>
	{#if ps?.course}
		<p class="t-body-m">
			Students see “Presentation ended”. Slides 1–{ps.currentSlide} of “{ps.title}” are now unlocked for review in {ps.course.name}.
			Exercise and results slides stay hidden. Attendance and answers stay in the course participation.
		</p>
	{:else}
	<p class="t-body-m">Answers and the list of who was connected are deleted for good. Students see “Presentation ended”.</p>
	<fieldset>
		<legend class="t-eyebrow muted">Review code for Moodle</legend>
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
	{/if}
	{#if endError}<p class="notice" role="alert">{endError}</p>{/if}
	<div class="dialog-actions">
		<Button variant="ghost" onclick={() => (endOpen = false)}>Cancel</Button>
		<Button variant="danger" loading={ending} onclick={endPresentation}>End presentation</Button>
	</div>
</Dialog>

<Dialog bind:open={resultOpen} title="Presentation ended" width={520}>
	{#if result}
		<p class="t-body-m">
			Post this code in Moodle. It unlocks slides 1–{result.maxSlide} of “{result.title}” — exercise and results slides stay hidden.
		</p>
		<div class="result">
			<div>
				<p class="t-code-display result-code">{formatCode(result.code)}</p>
				<p class="t-code-m muted">{studentHost()}/?code={result.code}</p>
			</div>
			<Button onclick={copyForMoodle}>{copied ? 'Copied' : 'Copy for Moodle'}</Button>
		</div>
		<p class="t-body-s muted">Copies the link and the code as one line. You can revoke it any time under Review codes.</p>
	{/if}
	<div class="dialog-actions">
		<Button variant="secondary" onclick={() => goto('/decks')}>Back to decks</Button>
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
