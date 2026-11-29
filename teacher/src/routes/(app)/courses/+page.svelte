<script lang="ts">
	import { onMount } from 'svelte';
	import { api } from '#lib/api.js';
	import { errorText, formatTime, t } from '#lib/i18n/index.svelte.js';
	import Badge from '#lib/components/Badge.svelte';
	import Button from '#lib/components/Button.svelte';
	import PageHeader from '#lib/components/PageHeader.svelte';
	import { courseMeta, groupByYear } from '#lib/courses.js';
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
			loadError = errorText(e, t.courses.loadFailed);
		}
	}
	onMount(load);

	async function reload() {
		reloading = true;
		try {
			list = await api<CourseListResponse>('/courses/reload', { method: 'POST', body: {} });
			loadError = null;
		} catch (e) {
			loadError = errorText(e, t.courses.reloadFailed);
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
				? t.courses.whereFolder(folder)
				: res.rosterFiles.length > 0
					? t.courses.whereFiles(res.rosterFiles.join(', '))
					: t.courses.whereYear;
		deletedNotice = t.courses.deleted(res.yearId, t.common.courses(res.deletedCourses), where);
		await load();
	}

	const hhmm = (iso: string) => formatTime(iso);
</script>

<svelte:head><title>{t.common.pageTitle(t.courses.title)}</title></svelte:head>

<PageHeader title={t.courses.title} subtitle={t.courses.subtitle}>
	{#snippet actions()}
		{#if list?.enabled}
			<span class="t-body-s muted">
				{#if list.loadedAt}{t.courses.rosterLoaded(hhmm(list.loadedAt))} · {/if}{t.common.courses(list.courses.length)}
			</span>
			<Button variant="secondary" loading={reloading} onclick={reload}>{t.courses.reloadRoster}</Button>
		{/if}
	{/snippet}
</PageHeader>

{#if loadError}<p class="t-body-m banner" role="alert">{loadError}</p>{/if}
{#if deletedNotice}<p class="t-body-m success" role="status">{deletedNotice}</p>{/if}

{#if list}
	{#if !list.enabled}
		<div class="empty">
			<h2 class="t-h3">{t.courses.noRosterTitle}</h2>
			<p class="t-body-m">
				{t.courses.noRosterBefore} <span class="t-code-m">ROSTER_DIR</span> {t.courses.noRosterAfter}
			</p>
		</div>
	{:else}
		{#if list.errors.length > 0}
			<div class="banner" role="alert">
				<h2 class="t-label-m">{t.courses.rosterErrors(list.errors.length)}</h2>
				<ul>
					{#each list.errors as err}
						<li class="t-body-s">{err.file} — {err.message}</li>
					{/each}
				</ul>
			</div>
		{/if}

		{#if groups.length === 0}
			<div class="empty">
				<h2 class="t-h3">{t.courses.noCoursesTitle}</h2>
				<p class="t-body-m">{t.courses.noCoursesText}</p>
			</div>
		{/if}

		{#each groups as { year, courses } (year.id)}
			<section>
				<div class="year-head">
					<h2 class="t-eyebrow muted">
						{year.id} · {year.archived ? t.courses.yearArchived : t.courses.yearCurrent}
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
							{t.courses.deleteYear}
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
								{#if c.livePresentationId != null}<Badge tone="live" dot>{t.common.presentingNow}</Badge>{/if}
								{#if year.archived}<Badge>{t.common.archived}</Badge>{/if}
								<Button
									variant={c.livePresentationId != null ? 'primary' : 'secondary'}
									href="/courses/{encodeURIComponent(c.id)}"
								>
									{t.courses.open}
								</Button>
							</div>
						</li>
					{/each}
				</ul>
			</section>
		{/each}

		<p class="t-body-s muted footnote">{t.courses.footnote}</p>
	{/if}
{:else if !loadError}
	<p class="t-body-m muted">{t.common.loading}</p>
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
