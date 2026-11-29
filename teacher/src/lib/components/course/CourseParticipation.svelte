<script lang="ts">
	import { onMount } from 'svelte';
	import { api, download } from '#lib/api.js';
	import { errorText, formatDateTime, t } from '#lib/i18n/index.svelte.js';
	import { lessonHeader, participationCell } from '#lib/participation.js';
	import type { ParticipationResponse } from '#lib/types.js';
	import Badge from '../Badge.svelte';
	import Button from '../Button.svelte';
	import Icon from '../Icon.svelte';
	import OpenAnswersDialog from './OpenAnswersDialog.svelte';

	interface Props {
		courseId: string;
	}
	let { courseId }: Props = $props();

	let data = $state<ParticipationResponse | null>(null);
	let error = $state<string | null>(null);
	let exporting = $state(false);

	onMount(async () => {
		try {
			data = await api<ParticipationResponse>(`/courses/${encodeURIComponent(courseId)}/participation`);
		} catch (e) {
			error = errorText(e, t.participation.loadFailed);
		}
	});

	async function exportCsv() {
		exporting = true;
		error = null;
		try {
			await download(`/courses/${encodeURIComponent(courseId)}/participation.csv`, 'participation.csv');
		} catch (e) {
			error = errorText(e, t.participation.exportFailed);
		} finally {
			exporting = false;
		}
	}

	let answersFor = $state<{ id: number; label: string } | null>(null);
	let answersOpen = $state(false);
	function showOpenAnswers(l: { presentationId: number; startedAt: string; title: string }) {
		answersFor = { id: l.presentationId, label: lessonHeader(l) };
		answersOpen = true;
	}

	const fullDate = (iso: string) => formatDateTime(iso);
</script>

{#if error}<p class="t-body-m notice" role="alert">{error}</p>{/if}

{#if data}
	{#if data.lessons.length === 0}
		<p class="t-body-m empty">{t.participation.empty}</p>
	{:else}
		<div class="bar">
			<p class="t-body-s muted">{t.participation.hint}</p>
			<Button variant="secondary" loading={exporting} onclick={exportCsv}>
				{t.participation.exportCsv}
				{#snippet icon()}<Icon name="upload" size={18} />{/snippet}
			</Button>
		</div>

		<div class="table-wrap">
			<table>
				<thead>
					<tr>
						<th class="sticky">{t.participation.student}</th>
						{#each data.lessons as l (l.presentationId)}
							<th title="{fullDate(l.startedAt)} · {l.title}">
								{lessonHeader(l)}
								{#if l.openAnswers > 0}
									<button type="button" class="link" onclick={() => showOpenAnswers(l)}>{t.participation.openAnswers(l.openAnswers)}</button>
								{/if}
							</th>
						{/each}
						<th>{t.participation.total}</th>
					</tr>
				</thead>
				<tbody>
					{#each data.students as s (s.email)}
						<tr class:blocked={s.blocked}>
							<td class="sticky">
								<strong class="t-label-m">{s.name}</strong>
								{#if s.blocked}<span class="t-body-s muted">{t.participation.revoked}</span>{/if}
							</td>
							{#each s.cells as cell, i (data.lessons[i]!.presentationId)}
								{@const view = participationCell(cell, data.lessons[i]!.runsOpened)}
								<td><Badge tone={view.tone}>{view.label}</Badge></td>
							{/each}
							<td class="total">{s.attended} / {data.lessons.length}</td>
						</tr>
					{/each}
				</tbody>
			</table>
		</div>
	{/if}
{:else if !error}
	<p class="t-body-m muted">{t.common.loading}</p>
{/if}

{#if answersFor}
	<OpenAnswersDialog bind:open={answersOpen} presentationId={answersFor.id} lesson={answersFor.label} />
{/if}

<style>
	.muted {
		color: var(--color-text-muted);
	}
	.notice {
		margin: var(--space-3) 0;
		padding: var(--space-3) var(--space-4);
		border-radius: var(--radius-md);
		background: var(--color-bg-incorrect);
		color: var(--color-text-danger);
	}
	.bar {
		display: flex;
		align-items: center;
		justify-content: space-between;
		gap: var(--space-4);
	}
	.bar p {
		max-width: 520px;
	}
	.table-wrap {
		margin-top: var(--space-4);
		overflow-x: auto;
		border: var(--border-width-thin) solid var(--color-border-default);
		border-radius: var(--radius-lg);
		background: var(--color-bg-surface);
	}
	table {
		width: 100%;
		border-collapse: collapse;
	}
	th {
		padding: var(--space-3) var(--space-4);
		background: var(--color-bg-subtle);
		color: var(--color-text-muted);
		font: 700 12px/16px var(--font-sans);
		letter-spacing: 0.06em;
		text-align: left;
		text-transform: uppercase;
		white-space: nowrap;
	}
	.link {
		display: block;
		margin-top: 2px;
		padding: 0;
		border: 0;
		background: none;
		color: var(--color-text-action);
		font: 600 12px/16px var(--font-sans);
		letter-spacing: normal;
		text-transform: none;
		cursor: pointer;
	}
	td {
		padding: var(--space-3) var(--space-4);
		border-top: var(--border-width-thin) solid var(--color-border-default);
		vertical-align: middle;
		white-space: nowrap;
	}
	.sticky {
		position: sticky;
		left: 0;
		background: var(--color-bg-surface);
	}
	th.sticky {
		background: var(--color-bg-subtle);
	}
	td strong {
		display: block;
	}
	.total {
		font-weight: 700;
	}
	tr.blocked td {
		opacity: 0.6;
	}
	.empty {
		padding: var(--space-10) var(--space-6);
		border: var(--border-width-thin) dashed var(--color-border-strong);
		border-radius: var(--radius-lg);
		background: var(--color-bg-surface);
		color: var(--color-text-muted);
		text-align: center;
	}
	@media (max-width: 700px) {
		.bar {
			flex-direction: column;
			align-items: flex-start;
		}
	}
</style>
