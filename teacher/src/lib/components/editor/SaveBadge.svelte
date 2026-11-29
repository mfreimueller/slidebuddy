<script lang="ts">
	import type { EditorSession } from '#lib/editor/session.svelte.js';
	import { formatTime, t } from '#lib/i18n/index.svelte.js';
	import Badge from '../Badge.svelte';

	interface Props {
		session: EditorSession;
	}
	let { session }: Props = $props();

	const text = $derived.by(() => {
		const s = t.editor.save;
		switch (session.saveState) {
			case 'saved':
				return session.savedAt ? s.savedAt(formatTime(session.savedAt)) : s.saved;
			case 'saving':
				return s.saving;
			case 'dirty':
				return s.dirty;
			case 'conflict':
				return s.conflict;
			case 'error':
				return s.error;
		}
	});
	const tone = $derived(
		session.saveState === 'saved' ? 'correct' : session.saveState === 'error' || session.saveState === 'conflict' ? 'incorrect' : 'partial'
	);
</script>

<!-- role=status announces the changes politely; the problem text is a separate alert -->
<div class="wrap">
	<span role="status" aria-label={t.editor.save.aria}>
		<Badge {tone} dot>{text}</Badge>
	</span>
	{#if session.saveState === 'error' && session.saveProblem}
		<p class="problem" role="alert">
			<span>
				{#if session.saveProblem.kind === 'network'}{session.saveProblem.message} {t.editor.save.retrying}
				{:else}
					{session.saveProblem.slide === null ? t.editor.save.deckLevel : ''}
					{session.saveProblem.message}
				{/if}
			</span>
			{#if session.saveProblem.slide !== null}
				<button type="button" onclick={() => session.selectSlide(session.saveProblem!.slide! - 1, { scroll: session.mode === 'markdown' })}>
					{t.editor.save.jump(session.saveProblem.slide)}
				</button>
			{/if}
			{#if session.saveProblem.kind === 'network'}
				<button type="button" onclick={() => void session.flush()}>{t.editor.save.now}</button>
			{/if}
		</p>
	{/if}
</div>

<style>
	.wrap {
		position: relative;
		display: inline-flex;
	}
	.problem {
		position: absolute;
		top: calc(100% + 8px);
		right: 0;
		z-index: 20;
		display: flex;
		flex-direction: column;
		align-items: flex-start;
		gap: var(--space-2);
		width: 340px;
		padding: var(--space-3) var(--space-4);
		border: var(--border-width-thin) solid var(--color-border-incorrect);
		border-radius: var(--radius-md);
		background: var(--color-bg-incorrect);
		box-shadow: 0 8px 24px rgb(22 24 29 / 0.15);
		color: var(--color-text-danger);
		font: 400 14px/20px var(--font-sans);
		overflow-wrap: anywhere;
	}
	.problem button {
		padding: 4px 10px;
		border: var(--border-width-thin) solid var(--color-border-incorrect);
		border-radius: var(--radius-sm);
		background: var(--color-bg-surface);
		color: var(--color-text-danger);
		font: 700 13px/18px var(--font-sans);
		cursor: pointer;
	}
</style>
