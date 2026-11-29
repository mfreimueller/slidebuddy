<script lang="ts">
	import { t } from '#lib/i18n/index.svelte.js';

	interface Props {
		notes: string[];
		onchange: (notes: string[]) => void;
	}
	let { notes, onchange }: Props = $props();
	const uid = $props.id();

	// No notes yet: one empty field. Several (rare): one field each.
	const fields = $derived(notes.length > 0 ? notes : ['']);

	function set(i: number, text: string) {
		const next = fields.map((n, k) => (k === i ? text : n));
		onchange(next.filter((n) => n.trim() !== ''));
	}
</script>

<div class="notes">
	<span class="label" id="{uid}-l">{t.editor.notes.label}</span>
	{#each fields as note, i (i)}
		<textarea
			rows="2"
			value={note}
			placeholder={t.editor.notes.placeholder}
			aria-label={fields.length > 1 ? `${t.editor.notes.label}: ${t.editor.notes.noteN(i + 1)}` : t.editor.notes.label}
			aria-labelledby={fields.length > 1 ? undefined : `${uid}-l`}
			oninput={(e) => set(i, e.currentTarget.value)}
		></textarea>
	{/each}
</div>

<style>
	.notes {
		display: flex;
		flex-direction: column;
		gap: 6px;
	}
	.label {
		font: 700 14px/18px var(--font-sans);
	}
	textarea {
		padding: 11px var(--space-4);
		border: var(--border-width-default) solid var(--color-border-strong);
		border-radius: var(--radius-md);
		background: var(--color-bg-surface);
		font-size: 16px;
		resize: vertical;
	}
	textarea:focus {
		outline: none;
		border-color: var(--color-border-selected);
	}
</style>
