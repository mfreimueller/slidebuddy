<script lang="ts">
	import { api, download } from '#lib/api.js';
	import { errorText, t } from '#lib/i18n/index.svelte.js';
	import type { OpenAnswersResponse } from '#lib/types.js';
	import Button from '../Button.svelte';
	import Dialog from '../Dialog.svelte';
	import Icon from '../Icon.svelte';

	interface Props {
		open: boolean;
		presentationId: number;
		/** Lesson label for the dialog title. */
		lesson: string;
	}
	let { open = $bindable(), presentationId, lesson }: Props = $props();

	let data = $state<OpenAnswersResponse | null>(null);
	let error = $state<string | null>(null);
	let exporting = $state(false);

	// Loaded when the dialog opens (the participation response does not say which lessons have open answers).
	$effect(() => {
		if (!open) return;
		data = null;
		error = null;
		let cancelled = false;
		api<OpenAnswersResponse>(`/teacher/presentations/${presentationId}/open-answers`)
			.then((res) => {
				if (!cancelled) data = res;
			})
			.catch((e) => {
				if (!cancelled) error = errorText(e, t.openAnswers.loadFailed);
			});
		return () => (cancelled = true);
	});

	async function exportCsv() {
		exporting = true;
		error = null;
		try {
			await download(`/teacher/presentations/${presentationId}/open-answers.csv`, 'open-answers.csv');
		} catch (e) {
			error = errorText(e, t.openAnswers.csvFailed);
		} finally {
			exporting = false;
		}
	}
</script>

<Dialog bind:open title={t.openAnswers.dialogTitle(lesson)} width={720}>
	{#if error}<p class="t-body-m notice" role="alert">{error}</p>{/if}
	{#if data}
		{#if data.exercises.length === 0}
			<p class="t-body-m muted">{t.openAnswers.noOpenAnswers}</p>
		{:else}
			<div class="list">
				{#each data.exercises as ex (ex.exerciseId)}
					<section>
						<h3 class="t-label-m">{ex.title}</h3>
						<p class="t-body-s muted prompt">{ex.prompt}</p>
						{#if ex.answers.length === 0}
							<p class="t-body-s muted">{t.openAnswers.noneFinal}</p>
						{:else}
							<ul>
								{#each ex.answers as a, i (a.name + a.submittedAt + i)}
									<li>
										<strong class="t-label-m">{a.name}</strong>
										{#if a.text !== undefined}<span class="text">{a.text}</span>{:else}<span class="done">{t.openAnswers.doneMark}</span>{/if}
									</li>
								{/each}
							</ul>
						{/if}
					</section>
				{/each}
			</div>
		{/if}
	{:else if !error}
		<p class="t-body-m muted">{t.common.loading}</p>
	{/if}
	<div class="actions">
		<Button variant="ghost" onclick={() => (open = false)}>{t.common.close}</Button>
		{#if data && data.exercises.length > 0}
			<Button variant="secondary" loading={exporting} onclick={exportCsv}>
				{t.openAnswers.downloadCsv}
				{#snippet icon()}<Icon name="upload" size={18} />{/snippet}
			</Button>
		{/if}
	</div>
</Dialog>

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
	.list {
		display: flex;
		flex-direction: column;
		gap: var(--space-5);
		max-height: 60vh;
		overflow-y: auto;
	}
	section {
		display: flex;
		flex-direction: column;
		gap: var(--space-2);
	}
	.prompt {
		margin: 0;
		white-space: pre-line;
	}
	ul {
		display: flex;
		flex-direction: column;
		margin: 0;
		padding: 0;
		list-style: none;
	}
	li {
		display: flex;
		flex-direction: column;
		gap: 2px;
		padding: var(--space-2) 0;
		border-bottom: var(--border-width-thin) solid var(--color-border-default);
	}
	.text {
		white-space: pre-line;
		overflow-wrap: anywhere;
	}
	.done {
		color: var(--color-text-correct);
		font-weight: 600;
	}
	.actions {
		display: flex;
		justify-content: flex-end;
		gap: var(--space-3);
		margin-top: var(--space-4);
	}
</style>
