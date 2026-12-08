<script lang="ts">
	import type { EditorSession } from '#lib/editor/session.svelte.js';
	import { t } from '#lib/i18n/index.svelte.js';
	import Badge from '../Badge.svelte';
	import Button from '../Button.svelte';
	import Icon from '../Icon.svelte';
	import Menu, { type MenuItem } from '../Menu.svelte';
	import SaveBadge from './SaveBadge.svelte';

	interface Props {
		session: EditorSession;
		presenting: boolean;
		onpresent: () => void;
		ondownload: (kind: 'md' | 'zip') => void;
	}
	let { session, presenting, onpresent, ondownload }: Props = $props();

	let menuOpen = $state(false);
	let menuPos = $state({ x: 0, y: 0 });
	const items = $derived<MenuItem[]>([
		{ label: t.decks.downloadMd, onselect: () => ondownload('md') },
		{ label: t.decks.downloadZip, onselect: () => ondownload('zip') }
	]);
	function toggleMenu(e: MouseEvent) {
		const r = (e.currentTarget as HTMLElement).getBoundingClientRect();
		menuPos = { x: r.right - 200, y: r.bottom + 4 };
		menuOpen = !menuOpen;
	}

	const summary = $derived(
		t.editor.summary(
			session.folder,
			t.common.slides(session.slideCountNow),
			session.exerciseSlideCount > 0 ? t.common.exercises(session.exerciseSlideCount) : ''
		)
	);
</script>

<header class="bar">
	<a class="back" href="/decks" aria-label={t.editor.backToDecksAria}>
		<Icon name="arrow-left" size={16} />
		{t.editor.backToDecks}
	</a>
	<div class="title">
		<h1 class="t-label-l">{session.title}</h1>
		<p class="t-body-s meta">{summary}</p>
	</div>
	<div class="grow"></div>

	{#if session.readOnly}
		<Badge>{t.editor.readOnly.badge}</Badge>
	{:else}
	<div class="history" role="group" aria-label="{t.editor.undo} / {t.editor.redo}">
		<button type="button" disabled={!session.canUndo} aria-label={t.editor.undo} title={t.editor.undoTitle} onclick={() => session.undo()}>
			<Icon name="undo" size={18} />
		</button>
		<button type="button" disabled={!session.canRedo} aria-label={t.editor.redo} title={t.editor.redoTitle} onclick={() => session.redo()}>
			<Icon name="redo" size={18} />
		</button>
	</div>

	<SaveBadge {session} />

	<div class="mode" role="group" aria-label={t.editor.mode.label}>
		<button type="button" aria-pressed={session.mode === 'form'} onclick={() => session.setMode('form')}>{t.editor.mode.form}</button>
		<button type="button" aria-pressed={session.mode === 'markdown'} onclick={() => session.setMode('markdown')}>{t.editor.mode.markdown}</button>
	</div>

	{/if}

	<Button loading={presenting} onclick={onpresent}>
		{t.common.present}
		{#snippet icon()}<Icon name="play" size={14} />{/snippet}
	</Button>

	<button type="button" class="more" aria-label={t.editor.moreActions} aria-haspopup="menu" aria-expanded={menuOpen} onclick={toggleMenu}>
		<Icon name="more" size={18} />
	</button>
	<Menu open={menuOpen} {items} label={t.editor.moreActions} pos={menuPos} onclose={() => (menuOpen = false)} />
</header>

<style>
	.bar {
		display: flex;
		align-items: center;
		gap: var(--space-4);
		padding: var(--space-3) var(--space-5);
		border-bottom: var(--border-width-thin) solid var(--color-border-default);
		background: var(--color-bg-surface);
	}
	.back {
		display: inline-flex;
		align-items: center;
		gap: 6px;
		color: var(--color-text-action);
		font: 700 14px/20px var(--font-sans);
		text-decoration: none;
	}
	.back:hover {
		text-decoration: underline;
	}
	.title {
		min-width: 0;
	}
	h1 {
		overflow: hidden;
		text-overflow: ellipsis;
		white-space: nowrap;
	}
	.meta {
		color: var(--color-text-muted);
	}
	.grow {
		flex: 1;
	}
	.history {
		display: inline-flex;
		gap: 2px;
	}
	.history button {
		display: grid;
		place-items: center;
		width: 34px;
		height: 34px;
		padding: 0;
		border: 0;
		border-radius: var(--radius-sm);
		background: none;
		color: var(--color-text-secondary);
		cursor: pointer;
	}
	.history button:hover:not(:disabled) {
		background: var(--color-bg-subtle);
	}
	.history button:disabled {
		opacity: 0.35;
		cursor: default;
	}
	.more {
		display: grid;
		place-items: center;
		width: 36px;
		height: 36px;
		padding: 0;
		border: 0;
		border-radius: var(--radius-sm);
		background: none;
		color: var(--color-text-muted);
		cursor: pointer;
	}
	.more:hover {
		background: var(--color-bg-subtle);
	}
	.mode {
		display: inline-flex;
		padding: 2px;
		border: var(--border-width-default) solid var(--color-border-strong);
		border-radius: var(--radius-md);
		background: var(--color-bg-surface);
	}
	.mode button {
		padding: 6px 14px;
		border: 0;
		border-radius: var(--radius-sm);
		background: none;
		color: var(--color-text-secondary);
		font: 700 14px/20px var(--font-sans);
		cursor: pointer;
	}
	.mode button[aria-pressed='true'] {
		background: var(--color-bg-selected);
		color: var(--color-text-info);
	}
	@media (max-width: 1100px) {
		.meta {
			display: none;
		}
	}
</style>
