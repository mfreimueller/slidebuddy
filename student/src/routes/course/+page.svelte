<script lang="ts">
	import { goto } from '$app/navigation';
	import { resolve } from '$app/paths';
	import { page } from '$app/state';
	import { onMount } from 'svelte';
	import { ApiError } from '#lib/api.js';
	import AccessRevoked from '#lib/components/AccessRevoked.svelte';
	import Button from '#lib/components/Button.svelte';
	import Icon from '#lib/components/Icon.svelte';
	import { errorText, t } from '#lib/i18n/index.svelte.js';
	import TopBar from '#lib/components/TopBar.svelte';
	import { handleSignedOut, isRevoked } from '#lib/course_guard.js';
	import { saveJoined } from '#lib/session.svelte.js';
	import { firstName, hasPrintable, loadSession, printQuery, sapi, slideRangeText, type StudentCourse } from '#lib/student.js';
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
				error = errorText(err);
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
			else error = errorText(err);
		} finally {
			joining = false;
		}
	}

	const deckHref = (slug: string) => `${resolve('/review')}?course=${encodeURIComponent(id)}&deck=${encodeURIComponent(slug)}`;
	const pdfHref = (slug: string) => `${resolve('/review/print')}${printQuery({ kind: 'course', courseId: id, slug }, true)}`;
	const allPdfHref = `${resolve('/course/print')}?id=${encodeURIComponent(id)}`;
	const printable = $derived(course?.decks.filter(hasPrintable).length ?? 0);
	const name = $derived(firstName(session?.name ?? ''));
</script>

<svelte:head><title>{t.course.pageTitle(course?.name ?? null)}</title></svelte:head>

{#if view === 'revoked'}
	<AccessRevoked {name} />
{:else}
	<TopBar {name} />
	<main>
		<a class="back" href={resolve('/courses')}><Icon name="arrow-left" size={18} />{t.common.yourCourses}</a>
		{#if view === 'loading'}
			<p class="muted" aria-busy="true">{t.common.loading}</p>
		{:else if view === 'notfound'}
			<h1 class="t-h1">{t.course.notFoundHeading}</h1>
			<p class="t-body-l muted">{t.course.notFoundLead}</p>
			<Button variant="secondary" size="l" block href={resolve('/courses')}>{t.common.yourCourses}</Button>
		{:else if view === 'error' || !course}
			<p class="err" role="alert">{error}</p>
		{:else}
			<div class="head">
				<h1 class="t-h1">{course.name}</h1>
				<p class="t-body-m muted">{course.subject} · {course.schoolYearId}{course.archived ? ` · ${t.course.archived}` : ''}</p>
			</div>

			{#if course.live && !course.archived}
				<section class="live" aria-label={t.course.liveNow}>
					<p class="t-label-m livelbl"><span class="dot" aria-hidden="true"></span>{t.course.liveNow}</p>
					<h2 class="t-h2">{course.live.title}</h2>
					<p class="t-body-m">{t.course.liveLead}</p>
					<Button size="l" block loading={joining} onclick={join}>{t.course.join}</Button>
					{#if error}<p class="err" role="alert">{error}</p>{/if}
				</section>
			{/if}

			<div class="revhead">
				<h2 class="t-eyebrow muted">{t.course.reviewHeading}</h2>
				{#if printable >= 2}
					<Button variant="secondary" href={allPdfHref}>{t.course.allAsPdf}</Button>
				{/if}
			</div>
			{#if course.decks.length === 0}
				<p class="t-body-m muted">{t.course.nothingToReview}</p>
			{/if}
			{#each course.decks as d (d.slug)}
				<div class="card">
					<a class="open" href={deckHref(d.slug)}>
						<span class="txt">
							<span class="t-label-l">{d.title}</span>
							<span class="t-body-s muted">{slideRangeText(d.unlockedTo, d.slideCount, d.openSlides, d.totalOpenSlides)}</span>
						</span>
						<Icon name="arrow-right" />
					</a>
					{#if hasPrintable(d)}
						<a class="pdf" href={pdfHref(d.slug)} aria-label={t.course.pdfOf(d.title)}>{t.course.pdf}</a>
					{/if}
				</div>
			{/each}
			{#if course.decks.length > 0}
				<p class="t-body-s muted">{t.course.exercisesLiveOnly}</p>
			{/if}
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
	.revhead {
		display: flex;
		flex-wrap: wrap;
		align-items: center;
		justify-content: space-between;
		gap: var(--space-3);
	}
	.revhead h2 {
		margin: 0;
	}
	.card {
		display: flex;
		align-items: center;
		gap: var(--space-2);
		padding-right: var(--space-3);
		border: var(--border-width-thin) solid var(--color-border-default);
		border-radius: var(--radius-lg);
		background: var(--color-bg-surface);
	}
	.open {
		display: flex;
		flex: 1;
		align-items: center;
		gap: var(--space-3);
		min-width: 0;
		padding: var(--space-5);
		border-radius: var(--radius-lg);
		color: inherit;
		text-decoration: none;
	}
	.txt :first-child {
		overflow-wrap: anywhere;
	}
	.pdf {
		display: inline-flex;
		align-items: center;
		justify-content: center;
		flex-shrink: 0;
		min-width: 44px;
		min-height: 44px;
		padding: 0 var(--space-3);
		border-radius: var(--radius-md);
		color: var(--color-text-action);
		font: 700 14px/20px var(--font-sans);
		text-decoration: none;
	}
	.open:focus-visible,
	.pdf:focus-visible {
		outline: 2px solid var(--color-text-action);
		outline-offset: 2px;
	}
	.txt {
		display: flex;
		flex: 1;
		flex-direction: column;
		gap: 2px;
		min-width: 0;
	}
</style>
