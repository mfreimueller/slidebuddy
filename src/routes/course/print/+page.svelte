<script lang="ts">
	// Whole course as one PDF: every deck with something to print, in course order, in one print sheet.
	import { resolve } from '$app/paths';
	import { page } from '$app/state';
	import { onMount } from 'svelte';
	import { ApiError } from '#lib/api.js';
	import AccessRevoked from '#lib/components/AccessRevoked.svelte';
	import Button from '#lib/components/Button.svelte';
	import PrintSheet from '#lib/components/PrintSheet.svelte';
	import { handleSignedOut, isRevoked } from '#lib/course_guard.js';
	import { errorText, t } from '#lib/i18n/index.svelte.js';
	import { firstName, hasPrintable, loadReviews, loadSession, sapi, type StudentCourse } from '#lib/student.js';
	import type { ReviewResponse } from '#lib/types.js';

	const id = page.url.searchParams.get('id') ?? '';
	const session = loadSession();
	const backHref = `${resolve('/course')}?id=${encodeURIComponent(id)}`;

	let course = $state<StudentCourse | null>(null);
	let reviews = $state<ReviewResponse[] | null>(null);
	let progress = $state({ done: 0, total: 0 });
	let view = $state<'loading' | 'ok' | 'revoked' | 'notfound' | 'error'>('loading');
	let error = $state<string | null>(null);

	onMount(async () => {
		if (!session) {
			handleSignedOut(new ApiError(401, 'SIGNED_OUT', 'You are signed out.'));
			return;
		}
		try {
			course = await sapi<StudentCourse>(`/student/courses/${encodeURIComponent(id)}`);
			const sources = course.decks
				.filter(hasPrintable)
				.map((d) => ({ kind: 'course' as const, courseId: id, slug: d.slug }));
			progress = { done: 0, total: sources.length };
			reviews = await loadReviews(sources, undefined, (done, total) => (progress = { done, total }));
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
</script>

<svelte:head>
	{#if !(view === 'ok' && reviews && reviews.length > 0)}
		<title>{t.print.pageTitle(course?.name ?? t.course.pageTitle(null))}</title>
	{/if}
</svelte:head>

{#if view === 'ok' && course && reviews && reviews.length > 0}
	<PrintSheet title={course.name} decks={reviews.map((r) => ({ css: r.css, slides: r.slides }))} {backHref} />
{:else if view === 'revoked'}
	<AccessRevoked name={firstName(session?.name ?? '')} />
{:else}
	<main class="msg" aria-busy={view === 'loading'}>
		{#if view === 'loading'}
			<p>{progress.total > 0 ? t.print.preparingProgress(progress.done, progress.total) : t.print.preparing}</p>
		{:else if view === 'notfound'}
			<p role="alert">{t.course.notFoundHeading}</p>
			<Button variant="secondary" href={resolve('/courses')}>{t.common.yourCourses}</Button>
		{:else if view === 'error'}
			<p role="alert">{error}</p>
			<Button variant="secondary" href={backHref}>{t.reviewPage.backToCourse}</Button>
		{:else}
			<p>{t.print.nothingToPrint}</p>
			<Button variant="secondary" href={backHref}>{t.reviewPage.backToCourse}</Button>
		{/if}
	</main>
{/if}

<style>
	.msg {
		display: flex;
		flex-direction: column;
		align-items: flex-start;
		gap: var(--space-4);
		padding: var(--space-5);
	}
	.msg p {
		margin: 0;
	}
</style>
