<script lang="ts" module>
	import { Annotation } from '@codemirror/state';
	const external = Annotation.define<boolean>();
</script>

<script lang="ts">
	import { defaultKeymap, history, historyKeymap } from '@codemirror/commands';
	import { markdown } from '@codemirror/lang-markdown';
	import { defaultHighlightStyle, syntaxHighlighting } from '@codemirror/language';
	import { EditorState } from '@codemirror/state';
	import { EditorView, drawSelection, highlightActiveLine, keymap, lineNumbers } from '@codemirror/view';
	import { onMount } from 'svelte';

	interface Props {
		value: string;
		/** Accessible name of the editor. */
		label: string;
		onchange: (value: string) => void;
		/** The caret moved to this character offset. */
		onselect?: (pos: number) => void;
		/** Moves the caret to `offset` and scrolls it to the top; a new `nonce` repeats the jump. */
		scrollTo?: { offset: number; nonce: number } | null;
	}
	let { value, label, onchange, onselect, scrollTo = null }: Props = $props();

	let host = $state<HTMLDivElement>();
	let view: EditorView | undefined;
	let lastNonce = -1;

	/** Inserts text at the caret (replacing the selection) and keeps the focus in the editor. */
	export function insert(text: string): void {
		if (!view) return;
		const { from, to } = view.state.selection.main;
		view.dispatch({ changes: { from, to, insert: text }, selection: { anchor: from + text.length }, userEvent: 'input' });
		view.focus();
	}

	onMount(() => {
		if (!host) return;
		view = new EditorView({
			parent: host,
			state: EditorState.create({
				doc: value,
				extensions: [
					lineNumbers(),
					history(),
					drawSelection(),
					highlightActiveLine(),
					markdown(),
					syntaxHighlighting(defaultHighlightStyle, { fallback: true }),
					keymap.of([...defaultKeymap, ...historyKeymap]),
					EditorView.lineWrapping,
					EditorView.contentAttributes.of({ 'aria-label': label, 'aria-multiline': 'true' }),
					EditorView.updateListener.of((u) => {
						if (u.docChanged && !u.transactions.some((tr) => tr.annotation(external))) onchange(u.state.doc.toString());
						if (u.selectionSet) onselect?.(u.state.selection.main.head);
					})
				]
			})
		});
		if (scrollTo) jump(scrollTo);
		return () => view?.destroy();
	});

	function jump(req: { offset: number; nonce: number }) {
		if (!view || req.nonce === lastNonce) return;
		lastNonce = req.nonce;
		const pos = Math.min(req.offset, view.state.doc.length);
		view.dispatch({ selection: { anchor: pos }, effects: EditorView.scrollIntoView(pos, { y: 'start', yMargin: 8 }) });
	}

	// The text changed from outside (undo/redo, reload): replace the document.
	$effect(() => {
		const v = value.replace(/\r\n?/g, '\n');
		if (view && view.state.doc.toString() !== v) {
			view.dispatch({ changes: { from: 0, to: view.state.doc.length, insert: v }, annotations: external.of(true) });
		}
	});

	$effect(() => {
		if (scrollTo) jump(scrollTo);
	});
</script>

<div class="editor" bind:this={host}></div>

<style>
	.editor {
		min-height: 0;
		height: 100%;
		border: var(--border-width-default) solid var(--color-border-strong);
		border-radius: var(--radius-md);
		background: var(--color-bg-surface);
		overflow: hidden;
	}
	.editor:focus-within {
		border-color: var(--color-border-selected);
	}
	.editor :global(.cm-editor) {
		height: 100%;
		font: 400 15px/22px var(--font-mono);
	}
	.editor :global(.cm-editor.cm-focused) {
		outline: none;
	}
	.editor :global(.cm-scroller) {
		font-family: var(--font-mono);
		overflow: auto;
	}
	.editor :global(.cm-gutters) {
		border-right: var(--border-width-thin) solid var(--color-border-default);
		background: var(--color-bg-page);
		color: var(--color-text-subtle);
	}
	.editor :global(.cm-activeLine),
	.editor :global(.cm-activeLineGutter) {
		background: var(--color-bg-selected);
	}
	.editor :global(.cm-content) {
		padding: 8px 0;
	}
</style>
