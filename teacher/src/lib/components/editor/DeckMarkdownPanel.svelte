<script lang="ts">
	import type { EditorSession } from '#lib/editor/session.svelte.js';
	import { t } from '#lib/i18n/index.svelte.js';
	import CodeEditor from './CodeEditor.svelte';
	import InsertImageButton from './InsertImageButton.svelte';

	interface Props {
		session: EditorSession;
	}
	let { session }: Props = $props();

	let editor = $state<CodeEditor>();
</script>

<div class="panel">
	<header>
		<h2 class="t-h3">{t.editor.markdown.deckMode}</h2>
		<p class="t-body-s hint">{t.editor.markdown.deckHint}</p>
	</header>
	<div class="tools">
		<span class="t-label-s">{t.editor.markdown.deckLabel}</span>
		<InsertImageButton upload={(f) => session.uploadImage(f)} oninsert={(md) => editor?.insert(md)} />
	</div>
	<div class="editor">
		<CodeEditor
			bind:this={editor}
			value={session.markdown}
			label={t.editor.markdown.deckLabel}
			onchange={(md) => session.setMarkdown(md)}
			onselect={(pos) => session.selectByOffset(pos)}
			scrollTo={session.scrollRequest}
		/>
	</div>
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
