<script lang="ts">
	import { mount, unmount } from 'svelte';
	import type { EditorSession } from '#lib/editor/session.svelte.js';
	import { t } from '#lib/i18n/index.svelte.js';
	import ExercisePreview from '../ExercisePreview.svelte';
	import SlideView from '../SlideView.svelte';

	interface Props {
		session: EditorSession;
	}
	let { session }: Props = $props();

	const n = $derived(session.selected + 1);
	const total = $derived(session.slideCountNow);
	const slideErrors = $derived(session.renderErrors.filter((e) => e.slide === n).map((e) => e.message));

	function mountExercise(el: HTMLElement, k: number): () => void {
		const exercise = session.previewExercises[k];
		if (!exercise) return () => {};
		const instance = mount(ExercisePreview, { target: el, props: { exercise, n: k + 1 } });
		return () => void unmount(instance);
	}
</script>

<aside class="preview" aria-label={t.editor.preview.label} aria-busy={session.previewLoading}>
	<div class="head">
		<h2 class="t-eyebrow">{t.editor.preview.eyebrow}</h2>
		<span class="t-body-s hint">{t.editor.preview.hint}</span>
	</div>

	<div class="frame">
		{#if session.previewHtml}
			<SlideView html={session.previewHtml} css={session.previewCss} {mountExercise} />
		{:else}
			<div class="empty" role="status">{session.previewLoading ? t.editor.preview.loading : ''}</div>
		{/if}
	</div>

	{#if slideErrors.length > 0}
		<div class="problem" role="alert">
			<strong>{t.editor.preview.slideInvalid}</strong>
			{#each slideErrors as m (m)}<p>{m}</p>{/each}
		</div>
	{/if}
	{#if session.previewError}<p class="problem" role="alert">{t.editor.preview.failed} {session.previewError}</p>{/if}

	<div class="nav">
		<button type="button" disabled={n <= 1} onclick={() => session.selectSlide(session.selected - 1, { scroll: session.mode === 'markdown' })}>
			{t.editor.preview.prev(n - 1)}
		</button>
		<span class="t-label-s pos">{t.editor.preview.position(n, total)}</span>
		<button type="button" disabled={n >= total} onclick={() => session.selectSlide(session.selected + 1, { scroll: session.mode === 'markdown' })}>
			{t.editor.preview.next(n + 1)}
		</button>
	</div>

	<div class="saved">
		<strong>{t.editor.preview.autoSavedTitle}</strong>
		<p class="t-body-s">{t.editor.preview.autoSavedText}</p>
	</div>
</aside>

<style>
	.preview {
		display: flex;
		flex-direction: column;
		gap: var(--space-4);
		min-height: 0;
		padding: var(--space-5) var(--space-6);
		overflow-y: auto;
		background: var(--color-bg-subtle);
	}
	.head {
		display: flex;
		align-items: baseline;
		justify-content: space-between;
		gap: var(--space-3);
	}
	h2,
	.hint {
		color: var(--color-text-muted);
	}
	.frame {
		overflow: hidden;
		border: var(--border-width-thin) solid var(--color-border-default);
		border-radius: var(--radius-sm);
		background: #fff;
	}
	.empty {
		display: grid;
		place-items: center;
		aspect-ratio: 16 / 9;
		color: var(--color-text-muted);
	}
	.problem {
		padding: var(--space-3) var(--space-4);
		border-radius: var(--radius-md);
		background: var(--color-bg-incorrect);
		color: var(--color-text-danger);
		font: 400 14px/20px var(--font-sans);
	}
	.nav {
		display: flex;
		align-items: center;
		justify-content: center;
		gap: var(--space-5);
	}
	.nav button {
		padding: 6px 10px;
		border: 0;
		border-radius: var(--radius-sm);
		background: none;
		color: var(--color-text-action);
		font: 700 15px/20px var(--font-sans);
		cursor: pointer;
	}
	.nav button:hover:not(:disabled) {
		background: var(--color-bg-selected);
	}
	.nav button:disabled {
		color: var(--color-text-subtle);
		cursor: default;
	}
	.pos {
		color: var(--color-text-secondary);
	}
	.saved {
		padding: var(--space-4) var(--space-5);
		border: var(--border-width-thin) solid var(--color-border-default);
		border-radius: var(--radius-lg);
		background: var(--color-bg-surface);
	}
	.saved p {
		margin-top: 4px;
		color: var(--color-text-muted);
	}
</style>
