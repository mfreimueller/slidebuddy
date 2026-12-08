<script lang="ts">
	import { beforeNavigate } from '$app/navigation';
	import { page } from '$app/state';
	import { onDestroy, onMount } from 'svelte';
	import Button from '#lib/components/Button.svelte';
	import ConflictDialog from '#lib/components/editor/ConflictDialog.svelte';
	import DeckMarkdownPanel from '#lib/components/editor/DeckMarkdownPanel.svelte';
	import EditorTopBar from '#lib/components/editor/EditorTopBar.svelte';
	import FormPanel from '#lib/components/editor/FormPanel.svelte';
	import MarkdownSlidePanel from '#lib/components/editor/MarkdownSlidePanel.svelte';
	import NewSlideDialog from '#lib/components/editor/NewSlideDialog.svelte';
	import PreviewPanel from '#lib/components/editor/PreviewPanel.svelte';
	import SlideRail from '#lib/components/editor/SlideRail.svelte';
	import { EditorSession } from '#lib/editor/session.svelte.js';
	import { api } from '#lib/api.js';
	import { downloadDeck } from '#lib/deckDownload.js';
	import { errorText, t } from '#lib/i18n/index.svelte.js';
	import { presentDeck } from '#lib/presentDeck.js';
	import type { DeckSummary } from '#lib/types.js';

	const session = new EditorSession(page.params.slug ?? '');

	let panel = $state<HTMLElement>();
	let presenting = $state(false);
	let presentError = $state<string | null>(null);
	let addOpen = $state(false);
	let addAt = $state(0);
	let duplicating = $state(false);

	const form = $derived(session.form);
	const markdownSlide = $derived(session.form.type === 'markdown' || session.slideAsMarkdown);

	onMount(() => void session.load());
	onDestroy(() => {
		void session.flush();
		session.dispose();
	});

	// Save when leaving: in the app, when the tab is hidden, and warn when closing with unsaved changes.
	beforeNavigate(() => {
		if (session.unsaved) void session.flush();
	});
	function onBeforeUnload(e: BeforeUnloadEvent) {
		if (session.unsaved) {
			e.preventDefault();
			e.returnValue = '';
		}
	}
	function onVisibility() {
		if (document.visibilityState === 'hidden' && session.unsaved) void session.flush();
	}

	function onKeydown(e: KeyboardEvent) {
		if (!(e.metaKey || e.ctrlKey) || e.altKey) return;
		const key = e.key.toLowerCase();
		// The Markdown editor has its own history (it knows its caret and selection).
		const inCode = (e.target as HTMLElement | null)?.closest?.('.cm-editor');
		if (key === 'z' && !inCode) {
			e.preventDefault();
			if (e.shiftKey) session.redo();
			else session.undo();
		} else if (key === 'y' && e.ctrlKey && !inCode) {
			e.preventDefault();
			session.redo();
		} else if (key === 's') {
			e.preventDefault();
			void session.flush();
		}
	}

	function focusPanel() {
		panel?.querySelector<HTMLElement>('input, textarea, select, .cm-content')?.focus();
	}

	function openAdd(at: number) {
		addAt = at;
		addOpen = true;
	}

	async function saveDownload(kind: 'md' | 'zip') {
		presentError = null;
		await session.flush();
		try {
			await downloadDeck(session.slug, kind);
		} catch (e) {
			presentError = errorText(e, t.decks.downloadFailed);
		}
	}

	/** Read-only deck: make the caller's own copy and open it in the editor. */
	async function duplicateAndOpen() {
		duplicating = true;
		presentError = null;
		try {
			const copy = await api<DeckSummary>(`/teacher/decks/${encodeURIComponent(session.slug)}/duplicate`, { method: 'POST', body: {} });
			// A full navigation: this page builds its session for one slug only.
			window.location.assign(`/decks/${encodeURIComponent(copy.slug)}/edit`);
		} catch (e) {
			presentError = errorText(e, t.editor.readOnly.duplicateFailed);
			duplicating = false;
		}
	}

	async function present() {
		presenting = true;
		presentError = null;
		await session.flush();
		if (session.saveState === 'conflict' || (session.saveState === 'error' && session.saveProblem?.kind === 'network')) {
			presenting = false;
			return;
		}
		try {
			await presentDeck(session.slug);
		} catch (e) {
			presentError = errorText(e, t.editor.presentFailed);
			presenting = false;
		}
	}
</script>

<svelte:head><title>{t.common.pageTitle(t.editor.pageTitle(session.title || session.slug))}</title></svelte:head>
<svelte:window onkeydown={onKeydown} onbeforeunload={onBeforeUnload} />
<svelte:document onvisibilitychange={onVisibility} />

{#if session.loaded}
	<div class="editor">
		<div class="chrome">
			<EditorTopBar {session} {presenting} onpresent={present} ondownload={saveDownload} />
			{#if session.readOnly}
				<div class="readonly t-body-m" role="status">
					<span>{t.editor.readOnly.bar}</span>
					<Button size="m" loading={duplicating} onclick={duplicateAndOpen}>{t.editor.readOnly.duplicate}</Button>
				</div>
			{/if}
			{#if presentError}<p class="banner t-body-s" role="alert">{presentError}</p>{/if}
		</div>
		<div class="body" class:wide={session.mode === 'markdown'} class:readonly={session.readOnly}>
			<SlideRail {session} onadd={openAdd} onenter={focusPanel} />
			{#if !session.readOnly}
				<!-- svelte-ignore a11y_no_noninteractive_element_interactions -->
				<section class="panel" bind:this={panel} aria-label={t.editor.panel.label} onfocusout={() => session.unsaved && void session.flush()}>
					{#if session.mode === 'markdown'}
						<DeckMarkdownPanel {session} />
					{:else if markdownSlide || form.type === 'markdown'}
						<MarkdownSlidePanel {session} />
					{:else}
						<FormPanel {session} {form} />
					{/if}
				</section>
			{/if}
			<PreviewPanel {session} />
		</div>
	</div>
	<NewSlideDialog bind:open={addOpen} position={addAt + 1} onpick={(kind) => session.addSlide(kind, addAt)} />
	<ConflictDialog {session} />
{:else if session.loadError}
	<main class="msg">
		<p role="alert">{session.loadError}</p>
		<Button variant="secondary" href="/decks">{t.decks.backToDecks}</Button>
	</main>
{:else}
	<main class="msg" aria-busy="true"><p>{t.common.loading}</p></main>
{/if}

<style>
	.editor {
		display: grid;
		grid-template-rows: auto minmax(0, 1fr);
		height: 100vh;
		overflow: hidden;
	}
	.readonly {
		display: flex;
		align-items: center;
		justify-content: space-between;
		gap: var(--space-4);
		padding: var(--space-2) var(--space-5);
		background: var(--color-bg-selected);
		color: var(--color-text-info);
		font-weight: 600;
	}
	.banner {
		margin: 0;
		padding: var(--space-2) var(--space-5);
		background: var(--color-bg-incorrect);
		color: var(--color-text-danger);
	}
	.body {
		display: grid;
		grid-template-columns: 232px minmax(420px, 600px) minmax(0, 1fr);
		min-height: 0;
	}
	.body.wide {
		grid-template-columns: 232px minmax(0, 1fr) minmax(320px, 36%);
	}
	.body.readonly {
		grid-template-columns: 232px minmax(0, 1fr);
	}
	.panel {
		min-height: 0;
		padding: var(--space-6);
		overflow-y: auto;
		background: var(--color-bg-page);
	}
	.msg {
		display: flex;
		flex-direction: column;
		align-items: flex-start;
		gap: var(--space-4);
		padding: var(--space-8);
	}
	@media (max-width: 1100px) {
		.body,
		.body.wide {
			grid-template-columns: 200px minmax(0, 1fr);
		}
		.body > :global(aside) {
			display: none;
		}
		.body.readonly > :global(aside) {
			display: block;
		}
	}
</style>
