<script lang="ts">
	import { onMount } from 'svelte';
	import { api, ApiError } from '#lib/api.js';
	import Badge from '#lib/components/Badge.svelte';
	import Button from '#lib/components/Button.svelte';
	import PageHeader from '#lib/components/PageHeader.svelte';
	import { courseMeta, groupByYear, plural } from '#lib/courses.js';
	import DeleteYearDialog from '#lib/components/course/DeleteYearDialog.svelte';
	import { commonFolder } from '#lib/participation.js';
	import type { CourseListResponse, DeleteYearResponse } from '#lib/types.js';

	let list = $state<CourseListResponse | null>(null);
	let loadError = $state<string | null>(null);
	let reloading = $state(false);

	const groups = $derived(list ? groupByYear(list) : []);

	async function load() {
		try {
			list = await api<CourseListResponse>('/courses');
			loadError = null;
		} catch (e) {
			loadError = e instanceof ApiError ? e.message : 'Could not load the courses.';
		}
	}
	onMount(load);

	async function reload() {
		reloading = true;
		try {
			list = await api<CourseListResponse>('/courses/reload', { method: 'POST', body: {} });
			loadError = null;
		} catch (e) {
			loadError = e instanceof ApiError ? e.message : 'Could not reload the roster.';
		} finally {
			reloading = false;
		}
	}

	let deleteYear = $state<{ id: string; courseNames: string[] } | null>(null);
	let deleteOpen = $state(false);
	let deletedNotice = $state<string | null>(null);

	function askDelete(id: string, courseNames: string[]) {
		deleteYear = { id, courseNames };
		deleteOpen = true;
	}

	async function onDeleted(res: DeleteYearResponse) {
		const folder = commonFolder(res.rosterFiles);
		const where =
			folder != null
				? `the folder “${folder}” in ROSTER_DIR`
				: res.rosterFiles.length > 0
					? `these roster files from ROSTER_DIR: ${res.rosterFiles.join(', ')}`
					: 'the roster files of that year from ROSTER_DIR';
		deletedNotice = `School year ${res.yearId} deleted (${plural(res.deletedCourses, 'course')}). You can now remove ${where}. SlideBuddy ignores that year from now on.`;
		await load();
	}

	const hhmm = (iso: string) => new Date(iso).toLocaleTimeString(undefined, { hour: '2-digit', minute: '2-digit' });
</script>

<svelte:head><title>Courses · SlideBuddy</title></svelte:head>

<PageHeader
	title="Courses"
	subtitle="Your courses from the roster on the server. Each course has one code for its Moodle course."
>
	{#snippet actions()}
		{#if list?.enabled}
			<span class="t-body-s muted">
				{#if list.loadedAt}Roster loaded {hhmm(list.loadedAt)} · {/if}{plural(list.courses.length, 'course')}
			</span>
			<Button variant="secondary" loading={reloading} onclick={reload}>Reload roster</Button>
		{/if}
	{/snippet}
</PageHeader>

{#if loadError}<p class="t-body-m banner" role="alert">{loadError}</p>{/if}
{#if deletedNotice}<p class="t-body-m success" role="status">{deletedNotice}</p>{/if}

{#if list}
	{#if !list.enabled}
		<div class="empty">
			<h2 class="t-h3">No roster configured</h2>
			<p class="t-body-m">
				Courses come from roster files on the server. Set <span class="t-code-m">ROSTER_DIR</span> to a folder with one JSON
				file per course and restart the backend.
			</p>
		</div>
	{:else}
		{#if list.errors.length > 0}
			<div class="banner" role="alert">
				<h2 class="t-label-m">{list.errors.length === 1 ? '1 roster file has a problem' : `${list.errors.length} roster files have problems`}</h2>
				<ul>
					{#each list.errors as err}
						<li class="t-body-s">{err.file} — {err.message}</li>
					{/each}
				</ul>
			</div>
		{/if}

		{#if groups.length === 0}
			<div class="empty">
				<h2 class="t-h3">No courses yet</h2>
				<p class="t-body-m">You are not listed as a teacher in any roster file. Add your email to a course and reload the roster.</p>
			</div>
		{/if}

		{#each groups as { year, courses } (year.id)}
			<section>
				<div class="year-head">
					<h2 class="t-eyebrow muted">
						{year.id} · {year.archived ? 'Archived — students can still review' : 'Current year'}
					</h2>
					{#if year.archived}
						<Button
							variant="ghost"
							onclick={() =>
								askDelete(
									year.id,
									courses.map((c) => c.name)
								)}
						>
							Delete year…
						</Button>
					{/if}
				</div>
				<ul class="rows">
					{#each courses as c (c.id)}
						<li class="row">
							<div class="info">
								<h3 class="t-label-m">{c.name}</h3>
								<p class="t-body-s muted">{courseMeta(c, year.archived)}</p>
							</div>
							<div class="actions">
								{#if c.livePresentationId != null}<Badge tone="live" dot>Presenting now</Badge>{/if}
								{#if year.archived}<Badge>Archived</Badge>{/if}
								<Button
									variant={c.livePresentationId != null ? 'primary' : 'secondary'}
									href="/courses/{encodeURIComponent(c.id)}"
								>
									Open
								</Button>
							</div>
						</li>
					{/each}
				</ul>
			</section>
		{/each}

		<p class="t-body-s muted footnote">
			Roster files live in ROSTER_DIR on the server, one JSON file per course. Changes show up after “Reload roster”.
		</p>
	{/if}
{:else if !loadError}
	<p class="t-body-m muted">Loading…</p>
{/if}

{#if deleteYear}
	<DeleteYearDialog bind:open={deleteOpen} yearId={deleteYear.id} courseNames={deleteYear.courseNames} ondeleted={onDeleted} />
{/if}

<style>
	.muted {
		color: var(--color-text-muted);
	}
	.banner {
		margin-bottom: var(--space-6);
		padding: var(--space-4);
		border: var(--border-width-thin) solid var(--color-border-incorrect);
		border-radius: var(--radius-lg);
		background: var(--color-bg-incorrect);
		color: var(--color-text-danger);
	}
	.success {
		margin-bottom: var(--space-6);
		padding: var(--space-4);
		border: var(--border-width-thin) solid var(--color-border-default);
		border-radius: var(--radius-lg);
		background: var(--color-bg-correct);
		color: var(--color-text-correct);
	}
	.year-head {
		display: flex;
		align-items: center;
		justify-content: space-between;
		gap: var(--space-3);
	}
	.banner ul {
		margin: var(--space-1) 0 0;
		padding: 0;
		list-style: none;
	}
	section {
		display: flex;
		flex-direction: column;
		gap: var(--space-3);
		margin-bottom: var(--space-8);
	}
	.rows {
		display: flex;
		flex-direction: column;
		gap: var(--space-3);
		margin: 0;
		padding: 0;
		list-style: none;
	}
	.row {
		display: flex;
		align-items: center;
		justify-content: space-between;
		gap: var(--space-4);
		padding: var(--space-4) var(--space-6);
		border: var(--border-width-thin) solid var(--color-border-default);
		border-radius: var(--radius-lg);
		background: var(--color-bg-surface);
	}
	.info {
		min-width: 0;
	}
	.actions {
		display: flex;
		align-items: center;
		gap: var(--space-3);
		flex-shrink: 0;
	}
	.footnote {
		max-width: 520px;
	}
	.empty {
		display: flex;
		flex-direction: column;
		gap: var(--space-2);
		padding: var(--space-10) var(--space-6);
		border: var(--border-width-thin) dashed var(--color-border-strong);
		border-radius: var(--radius-lg);
		background: var(--color-bg-surface);
		text-align: center;
	}
	.empty p {
		color: var(--color-text-muted);
	}
	@media (max-width: 700px) {
		.row {
			flex-wrap: wrap;
		}
	}
</style>
