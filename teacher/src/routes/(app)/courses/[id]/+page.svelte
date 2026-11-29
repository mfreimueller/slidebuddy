<script lang="ts">
	import { page } from '$app/state';
	import { api, ApiError } from '#lib/api.js';
	import Badge from '#lib/components/Badge.svelte';
	import Button from '#lib/components/Button.svelte';
	import CourseCodeCard from '#lib/components/course/CourseCodeCard.svelte';
	import CourseDecks from '#lib/components/course/CourseDecks.svelte';
	import CourseParticipation from '#lib/components/course/CourseParticipation.svelte';
	import CourseStudents from '#lib/components/course/CourseStudents.svelte';
	import PageHeader from '#lib/components/PageHeader.svelte';
	import { plural } from '#lib/courses.js';
	import type { CourseDetailResponse } from '#lib/types.js';

	const id = $derived(page.params.id ?? '');

	let course = $state<CourseDetailResponse | null>(null);
	let error = $state<string | null>(null);
	let tab = $state<'decks' | 'students' | 'participation'>('decks');

	async function load() {
		try {
			course = await api<CourseDetailResponse>(`/courses/${encodeURIComponent(id)}`);
			error = null;
		} catch (e) {
			error =
				e instanceof ApiError
					? e.status === 404
						? 'This course does not exist or is not yours.'
						: e.message
					: 'Could not load the course.';
		}
	}
	$effect(() => {
		void id;
		course = null;
		load();
	});

	const tabs = $derived([
		{ key: 'decks', label: 'Decks' },
		{ key: 'students', label: course ? `Students · ${course.students.length}` : 'Students' },
		{ key: 'participation', label: 'Participation' }
	] as const);
</script>

<svelte:head><title>{course?.name ?? 'Course'} · SlideBuddy</title></svelte:head>

{#if error}
	<PageHeader title="Course" crumbs={[{ label: 'Courses', href: '/courses' }]} />
	<p class="t-body-m notice" role="alert">{error}</p>
{:else if course}
	{@const archived = course.schoolYear.archived}
	<PageHeader
		title={course.name}
		subtitle="{course.subject} · class {course.className} · {course.schoolYear.id} · {plural(course.students.length, 'student')}"
		crumbs={[{ label: 'Courses', href: '/courses' }]}
	>
		{#snippet actions()}
			{#if archived}<Badge>Archived</Badge>{/if}
			{#if course!.livePresentationId != null}
				<Badge tone="live" dot>Presenting now</Badge>
				<Button href="/presentations/{course!.livePresentationId}">Open control panel</Button>
			{/if}
		{/snippet}
	</PageHeader>

	<div class="tabs" role="tablist" aria-label="Course">
		{#each tabs as t (t.key)}
			<button
				type="button"
				role="tab"
				id="tab-{t.key}"
				aria-selected={tab === t.key}
				aria-controls="panel-{t.key}"
				onclick={() => (tab = t.key)}
			>
				{t.label}
			</button>
		{/each}
	</div>

	<div class="layout">
		<div class="panel" role="tabpanel" id="panel-{tab}" aria-labelledby="tab-{tab}">
			{#if tab === 'decks'}
				{#key course.id}
					<CourseDecks courseId={course.id} {archived} livePresentationId={course.livePresentationId} refreshCourse={load} />
				{/key}
			{:else if tab === 'students'}
				<CourseStudents courseId={course.id} students={course.students} lessonCount={course.lessonCount} onchange={load} />
			{:else}
				<CourseParticipation courseId={course.id} />
			{/if}
		</div>
		<CourseCodeCard
				courseId={course.id}
				courseName={course.name}
				bind:code={course.code}
				bind:nameSigninUntil={course.nameSigninUntil}
				{archived}
			/>
	</div>
{:else}
	<p class="t-body-m muted">Loading…</p>
{/if}

<style>
	.muted {
		color: var(--color-text-muted);
	}
	.notice {
		padding: var(--space-3) var(--space-4);
		border-radius: var(--radius-md);
		background: var(--color-bg-incorrect);
		color: var(--color-text-danger);
	}
	.tabs {
		display: flex;
		gap: var(--space-2);
		margin-bottom: var(--space-6);
	}
	.tabs button {
		padding: 8px var(--space-4);
		border: 0;
		border-radius: var(--radius-full);
		background: none;
		color: var(--color-text-secondary);
		font: 700 15px/20px var(--font-sans);
		cursor: pointer;
	}
	.tabs button:hover {
		background: var(--color-bg-subtle);
	}
	.tabs button[aria-selected='true'] {
		background: var(--color-bg-selected);
		color: var(--color-text-info);
	}
	.layout {
		display: grid;
		grid-template-columns: minmax(0, 1fr) 320px;
		gap: var(--space-6);
		align-items: start;
	}
	.panel {
		min-width: 0;
	}
	@media (max-width: 1100px) {
		.layout {
			grid-template-columns: minmax(0, 1fr);
		}
	}
</style>
