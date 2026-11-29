<script lang="ts">
	import type { BoxData } from '#lib/editor/forms.js';
	import { t } from '#lib/i18n/index.svelte.js';
	import FormatField from './FormatField.svelte';

	interface Props {
		box: BoxData | null;
		position: 'top' | 'bottom';
		onchange: (box: BoxData | null, position: 'top' | 'bottom') => void;
	}
	let { box, position, onchange }: Props = $props();
	const uid = $props.id();

	type Choice = 'none' | 'note' | 'warning' | 'danger';
	const choice = $derived<Choice>(!box ? 'none' : box.variant === '' ? 'note' : box.variant);
	const choices = $derived<{ id: Choice; label: string }[]>([
		{ id: 'none', label: t.editor.box.none },
		{ id: 'note', label: t.editor.box.note },
		{ id: 'warning', label: t.editor.box.warning },
		{ id: 'danger', label: t.editor.box.danger }
	]);

	function pick(c: Choice) {
		if (c === 'none') return onchange(null, position);
		const variant = c === 'note' ? '' : c;
		onchange({ variant, text: box?.text ?? '', rawHtml: box?.rawHtml ?? null }, position);
	}
</script>

<fieldset class="box">
	<legend>{t.editor.box.heading}</legend>
	<p class="hint">{t.editor.box.hint}</p>
	<div class="chips" role="group" aria-label={t.editor.box.heading}>
		{#each choices as c (c.id)}
			<button type="button" aria-pressed={choice === c.id} onclick={() => pick(c.id)}>{c.label}</button>
		{/each}
	</div>
	{#if box}
		{#if box.rawHtml !== null}
			<p class="hint">{t.editor.box.complex}</p>
		{:else}
			<FormatField label={t.editor.box.text} value={box.text} oninput={(text) => onchange({ ...box, text }, position)} />
		{/if}
		<div class="pos" role="group" aria-label={t.editor.box.position}>
			<span id="{uid}-pos">{t.editor.box.position}:</span>
			<button type="button" aria-pressed={position === 'top'} onclick={() => onchange(box, 'top')}>{t.editor.box.top}</button>
			<button type="button" aria-pressed={position === 'bottom'} onclick={() => onchange(box, 'bottom')}>{t.editor.box.bottom}</button>
		</div>
	{/if}
</fieldset>

<style>
	.box {
		display: flex;
		flex-direction: column;
		gap: var(--space-3);
		margin: 0;
		padding: var(--space-4) var(--space-5);
		border: var(--border-width-thin) solid var(--color-border-default);
		border-radius: var(--radius-lg);
		background: var(--color-bg-surface);
	}
	legend {
		float: left;
		width: 100%;
		padding: 0;
		font: 700 15px/20px var(--font-sans);
	}
	legend + * {
		clear: both;
	}
	.hint {
		color: var(--color-text-muted);
		font: 400 14px/20px var(--font-sans);
	}
	.chips,
	.pos {
		display: flex;
		flex-wrap: wrap;
		align-items: center;
		gap: var(--space-2);
	}
	.pos span {
		color: var(--color-text-muted);
		font: 600 14px/18px var(--font-sans);
	}
	button {
		padding: 5px 14px;
		border: var(--border-width-thin) solid var(--color-border-strong);
		border-radius: var(--radius-full);
		background: var(--color-bg-surface);
		font: 600 14px/18px var(--font-sans);
		cursor: pointer;
	}
	button[aria-pressed='true'] {
		border-color: var(--color-border-selected);
		background: var(--color-bg-selected);
		color: var(--color-text-info);
	}
</style>
