<script lang="ts">
	import { api } from '#lib/api.js';
	import { copyTargets } from '#lib/courses.js';
	import { errorText, t } from '#lib/i18n/index.svelte.js';
	import type { CopyCourseDecksResponse, CourseListResponse } from '#lib/types.js';
	import Button from '../Button.svelte';
	import Dialog from '../Dialog.svelte';

	interface Props {
		open: boolean;
		courseId: string;
		/** Slugs to copy; the dialog title adapts to one or several. */
		slugs: string[];
		titleOf: (slug: string) => string;
	}
	let { open = $bindable(), courseId, slugs, titleOf }: Props = $props();

	let list = $state<CourseListResponse | null>(null);
	let selected = $state<string[]>([]);
	let error = $state<string | null>(null);
	let saving = $state(false);
	let result = $state<CopyCourseDecksResponse['results'] | null>(null);

	const groups = $derived(list ? copyTargets(list) : []);
	const nameOf = (id: string) => list?.courses.find((c) => c.id === id)?.name ?? id;

	// Fresh state and a fresh course list every time the dialog opens.
	$effect(() => {
		if (!open) return;
		selected = [];
		result = null;
		error = null;
		api<CourseListResponse>('/courses')
			.then((l) => (list = l))
			.catch((e) => (error = errorText(e, t.copyDecks.loadFailed)));
	});

	async function copy() {
		saving = true;
		error = null;
		try {
			const res = await api<CopyCourseDecksResponse>(`/courses/${encodeURIComponent(courseId)}/decks/copy`, {
				method: 'POST',
				body: { slugs, targets: selected }
			});
			result = res.results;
		} catch (e) {
			error = errorText(e, t.copyDecks.copyFailed);
		} finally {
			saving = false;
		}
	}
</script>

<Dialog bind:open title={slugs.length === 1 ? t.copyDecks.titleOne(titleOf(slugs[0]!)) : t.copyDecks.titleMany(slugs.length)} width={520}>
	{#if result}
		<ul class="results" role="status">
			{#each result as r (r.courseId)}
				<li class="t-body-m">
					<strong>{nameOf(r.courseId)}</strong>: {t.copyDecks.added(r.added.length)}{#if r.skipped.length > 0}{t.copyDecks.skipped(r.skipped.length)}{/if}
				</li>
			{/each}
		</ul>
		<div class="dialog-actions"><Button onclick={() => (open = false)}>{t.common.done}</Button></div>
	{:else}
		<p class="t-body-s muted">{t.copyDecks.note}</p>
		{#if error}<p class="t-body-m err" role="alert">{error}</p>{/if}
		{#if list}
			{#if groups.length === 0}
				<p class="t-body-m muted">{t.copyDecks.noOthers}</p>
			{/if}
			{#each groups as g (g.year.id)}
				<fieldset>
					<legend class="t-eyebrow muted">{g.year.id}</legend>
					{#each g.courses as c (c.id)}
						<label class="t-body-m">
							<input type="checkbox" value={c.id} bind:group={selected} disabled={c.id === courseId} />
							{c.name}
							<span class="t-body-s muted">· {c.id === courseId ? t.copyDecks.thisCourse : t.common.decks(c.deckCount)}</span>
						</label>
					{/each}
				</fieldset>
			{/each}
		{:else if !error}
			<p class="t-body-m muted">{t.common.loading}</p>
		{/if}
		<div class="dialog-actions">
			<Button variant="ghost" onclick={() => (open = false)}>{t.common.cancel}</Button>
			<Button disabled={selected.length === 0} loading={saving} onclick={copy}>
				{selected.length === 0 ? t.copyDecks.copy : t.copyDecks.copyToCourses(selected.length)}
			</Button>
		</div>
	{/if}
</Dialog>

<style>
	.muted {
		color: var(--color-text-muted);
	}
	.err {
		color: var(--color-text-danger);
	}
	fieldset {
		display: flex;
		flex-direction: column;
		gap: var(--space-2);
		margin: 0;
		padding: 0;
		border: 0;
	}
	label {
		display: flex;
		align-items: center;
		gap: var(--space-3);
		padding: var(--space-2) 0;
	}
	input[type='checkbox'] {
		width: 20px;
		height: 20px;
		accent-color: var(--color-bg-primary);
	}
	.results {
		display: flex;
		flex-direction: column;
		gap: var(--space-2);
		margin: 0;
		padding: 0;
		list-style: none;
	}
	.dialog-actions {
		display: flex;
		justify-content: flex-end;
		gap: var(--space-3);
	}
</style>
