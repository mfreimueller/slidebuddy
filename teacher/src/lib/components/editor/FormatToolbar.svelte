<script lang="ts">
	import { applyInline, type InlineKind } from '#lib/editor/inline.js';
	import { t } from '#lib/i18n/index.svelte.js';

	interface Props {
		/** The field the buttons act on (usually the one that had the focus last). */
		target: () => HTMLInputElement | HTMLTextAreaElement | null | undefined;
	}
	let { target }: Props = $props();

	const buttons: { kind: InlineKind; text: string; title: () => string; style?: string }[] = [
		{ kind: 'bold', text: 'B', title: () => t.editor.toolbar.boldTitle, style: 'font-weight:800' },
		{ kind: 'italic', text: 'I', title: () => t.editor.toolbar.italicTitle, style: 'font-style:italic' },
		{ kind: 'code', text: '</>', title: () => t.editor.toolbar.codeTitle, style: 'font-family:var(--font-mono)' },
		{ kind: 'link', text: 'Link', title: () => t.editor.toolbar.linkTitle }
	];

	function apply(kind: InlineKind) {
		const el = target();
		if (!el) return;
		const edit = applyInline(el.value, el.selectionStart ?? el.value.length, el.selectionEnd ?? el.value.length, kind);
		el.value = edit.value;
		// The field's own `input` handler turns this into a form change.
		el.dispatchEvent(new Event('input', { bubbles: true }));
		el.focus();
		el.setSelectionRange(edit.start, edit.end);
	}
</script>

<div class="toolbar" role="toolbar" aria-label={t.editor.toolbar.label}>
	{#each buttons as b (b.kind)}
		<!-- mousedown would move the focus (and the selection) out of the field -->
		<button type="button" title={b.title()} aria-label={b.title()} style={b.style} onmousedown={(e) => e.preventDefault()} onclick={() => apply(b.kind)}>
			{b.text}
		</button>
	{/each}
</div>

<style>
	.toolbar {
		display: inline-flex;
		gap: 6px;
	}
	button {
		min-width: 34px;
		height: 30px;
		padding: 0 10px;
		border: var(--border-width-thin) solid var(--color-border-strong);
		border-radius: var(--radius-sm);
		background: var(--color-bg-subtle);
		color: var(--color-text-primary);
		font: 700 13px/16px var(--font-sans);
		cursor: pointer;
	}
	button:hover {
		background: var(--color-bg-selected);
	}
</style>
