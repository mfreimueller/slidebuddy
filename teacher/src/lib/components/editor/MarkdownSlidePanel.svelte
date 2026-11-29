<script lang="ts">
	import { reasonKey } from '#lib/editor/reasons.js';
	import type { EditorSession } from '#lib/editor/session.svelte.js';
	import { t } from '#lib/i18n/index.svelte.js';
	import Button from '../Button.svelte';
	import CodeEditor from './CodeEditor.svelte';
	import InsertImageButton from './InsertImageButton.svelte';

	interface Props {
		session: EditorSession;
	}
	let { session }: Props = $props();

	let editor = $state<CodeEditor>();

	const why = $derived.by(() => {
		const reason = session.analysis.reason;
		if (reason === null) return t.editor.markdown.whyForm;
		const { key, level } = reasonKey(reason);
		const r = t.editor.reasons;
		const text = key === 'headingLevel' ? r.headingLevel(level ?? 1) : r[key];
		return t.editor.markdown.why(text);
	});
</script>

<div class="panel">
	<header>
		<p class="t-eyebrow eyebrow">{t.editor.markdown.eyebrow(session.selected + 1, session.slideCountNow)}</p>
		<h2 class="t-h3">{t.editor.markdown.heading}</h2>
	</header>

	<div class="info" role="note">
		<p class="t-body-m">{why}</p>
		{#if session.analysis.reason === null}
			<Button variant="secondary" onclick={() => (session.slideAsMarkdown = false)}>{t.editor.markdown.asForm}</Button>
		{/if}
	</div>

	<div class="tools">
		<span class="t-label-s">{t.editor.markdown.sliceLabel}</span>
		<InsertImageButton upload={(f) => session.uploadImage(f)} oninsert={(md) => editor?.insert(md)} />
	</div>
	{#key session.selected}
		<div class="editor">
			<CodeEditor bind:this={editor} value={session.currentMd} label={t.editor.markdown.sliceLabel} onchange={(md) => session.setSlideMarkdown(md)} />
		</div>
	{/key}
	<p class="t-body-s hint">{t.editor.markdown.hint}</p>
	<p class="t-body-s hint">{t.editor.markdown.editorHint}</p>
</div>

<style>
	.panel {
		display: flex;
		flex-direction: column;
		gap: var(--space-3);
		height: 100%;
		min-height: 0;
	}
	.eyebrow {
		color: var(--color-text-muted);
	}
	.info {
		display: flex;
		flex-direction: column;
		align-items: flex-start;
		gap: var(--space-3);
		padding: var(--space-4) var(--space-5);
		border: var(--border-width-thin) solid var(--color-bg-partial-strong);
		border-radius: var(--radius-md);
		background: var(--color-bg-partial);
		color: var(--color-text-partial);
	}
	.tools {
		display: flex;
		align-items: center;
		justify-content: space-between;
		gap: var(--space-3);
	}
	.editor {
		flex: 1;
		min-height: 260px;
	}
	.hint {
		color: var(--color-text-muted);
	}
</style>
