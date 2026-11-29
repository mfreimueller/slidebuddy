<script lang="ts">
	import { goto } from '$app/navigation';
	import { resolve } from '$app/paths';
	import { page } from '$app/state';
	import { onMount } from 'svelte';
	import { ApiError } from '#lib/api.js';
	import AccessRevoked from '#lib/components/AccessRevoked.svelte';
	import Button from '#lib/components/Button.svelte';
	import Icon from '#lib/components/Icon.svelte';
	import TopBar from '#lib/components/TopBar.svelte';
	import { handleSignedOut, isRevoked } from '#lib/course_guard.js';
	import { saveJoined } from '#lib/session.svelte.js';
	import { firstName, loadSession, sapi, slideRangeText, type StudentCourse } from '#lib/student.js';
	import type { JoinResponse } from '#lib/types.js';

	const id = page.url.searchParams.get('id') ?? '';
	const session = loadSession();

	let course = $state<StudentCourse | null>(null);
	let view = $state<'loading' | 'ok' | 'revoked' | 'notfound' | 'error'>('loading');
	let error = $state<string | null>(null);
	let joining = $state(false);

	onMount(async () => {
		if (!session) {
			void goto(resolve('/') + '?add=1', { replaceState: true });
			return;
		}
		try {
			course = await sapi<StudentCourse>(`/student/courses/${encodeURIComponent(id)}`);
			view = 'ok';
		} catch (err) {
			if (handleSignedOut(err)) return;
			if (isRevoked(err)) view = 'revoked';
			else if (err instanceof ApiError && err.status === 404) view = 'notfound';
			else {
				view = 'error';
				error = err instanceof Error ? err.message : 'Something went wrong.';
			}
		}
	});

	async function join() {
		error = null;
		joining = true;
		try {
			const res = await sapi<JoinResponse & { code: string }>(`/student/courses/${encodeURIComponent(id)}/live/join`, {
				method: 'POST'
			});
			saveJoined({ code: res.code, token: res.token, name: res.name });
			await goto(`${resolve('/live')}?code=${encodeURIComponent(res.code)}`);
		} catch (err) {
			if (handleSignedOut(err)) return;
			if (isRevoked(err)) view = 'revoked';
			else error = err instanceof ApiError && err.code === 'NOT_LIVE' ? 'The presentation just ended.' : err instanceof Error ? err.message : 'Something went wrong.';
		} finally {
			joining = false;
		}
	}

	const deckHref = (slug: string) => `${resolve('/review')}?course=${encodeURIComponent(id)}&deck=${encodeURIComponent(slug)}`;
	const name = $derived(firstName(session?.name ?? ''));
</script>

<svelte:head><title>{course?.name ?? 'Course'} · SlideBuddy</title></svelte:head>

{#if view === 'revoked'}
	<AccessRevoked {name} />
{:else}
	<TopBar {name} />
	<main>
		<a class="back" href={resolve('/courses')}><Icon name="arrow-left" size={18} />Your courses</a>
		{#if view === 'loading'}
			<p class="muted" aria-busy="true">Loading…</p>
		{:else if view === 'notfound'}
			<h1 class="t-h1">We couldn’t find this course</h1>
			<p class="t-body-l muted">It may not be one of your courses (any more).</p>
			<Button variant="secondary" size="l" block href={resolve('/courses')}>Your courses</Button>
		{:else if view === 'error' || !course}
			<p class="err" role="alert">{error}</p>
		{:else}
			<div class="head">
				<h1 class="t-h1 mono">{course.name}</h1>
				<p class="t-body-m muted">{course.subject} · {course.schoolYearId}{course.archived ? ' · archived' : ''}</p>
			</div>

			{#if course.live && !course.archived}
				<section class="live" aria-label="Live now">
					<p class="t-label-m livelbl"><span class="dot" aria-hidden="true"></span>Live now</p>
					<h2 class="t-h2 mono">{course.live.title}</h2>
					<p class="t-body-m">Your teacher is presenting. Join to follow along and answer exercises.</p>
					<Button size="l" block loading={joining} onclick={join}>Join</Button>
					{#if error}<p class="err" role="alert">{error}</p>{/if}
				</section>
			{/if}

			<h2 class="t-eyebrow muted">Review</h2>
			{#if course.decks.length === 0}
				<p class="t-body-m muted">Nothing to review yet. Decks appear here as your teacher presents them.</p>
			{/if}
			{#each course.decks as d (d.slug)}
				<a class="card" href={deckHref(d.slug)}>
					<span class="txt">
						<span class="t-label-l mono">{d.title}</span>
						<span class="t-body-s muted">{slideRangeText(d.unlockedTo, d.slideCount)}</span>
					</span>
					<Icon name="arrow-right" />
				</a>
			{/each}
			<p class="t-body-s muted">Exercises are only shown live. More decks appear here as your teacher presents them.</p>
		{/if}
	</main>
{/if}

<style>
	main {
		display: flex;
		flex-direction: column;
		gap: var(--space-4);
		max-width: 520px;
		margin: 0 auto;
		padding: 0 var(--space-5) var(--space-8);
	}
	.mono {
		font-family: var(--font-mono);
	}
	.muted {
		margin: 0;
		color: var(--color-text-muted);
	}
	.err {
		margin: 0;
		color: var(--color-text-incorrect);
	}
	.back {
		display: inline-flex;
		align-items: center;
		gap: var(--space-2);
		align-self: flex-start;
		color: var(--color-text-action);
		font: 700 16px/24px var(--font-sans);
		text-decoration: none;
	}
	.head h1 {
		margin: var(--space-3) 0 var(--space-1);
	}
	.live {
		display: flex;
		flex-direction: column;
		gap: var(--space-3);
		padding: var(--space-5);
		border-radius: var(--radius-lg);
		background: var(--color-bg-live);
		color: var(--color-text-live);
	}
	.live h2,
	.live p {
		margin: 0;
	}
	.livelbl {
		display: flex;
		align-items: center;
		gap: var(--space-2);
	}
	.dot {
		width: 8px;
		height: 8px;
		border-radius: var(--radius-full);
		background: var(--color-status-live);
	}
	h2.muted {
		margin-top: var(--space-3);
	}
	.card {
		display: flex;
		align-items: center;
		gap: var(--space-3);
		padding: var(--space-5);
		border: var(--border-width-thin) solid var(--color-border-default);
		border-radius: var(--radius-lg);
		background: var(--color-bg-surface);
		color: inherit;
		text-decoration: none;
	}
	.txt {
		display: flex;
		flex: 1;
		flex-direction: column;
		gap: 2px;
		min-width: 0;
	}
</style>
