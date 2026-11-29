<script lang="ts">
	import type { EditorSession } from '#lib/editor/session.svelte.js';
	import type { Form, SlideForm, SlideType } from '#lib/editor/forms.js';
	import { t } from '#lib/i18n/index.svelte.js';
	import BackgroundForm from './BackgroundForm.svelte';
	import BulletsForm from './BulletsForm.svelte';
	import CodeForm from './CodeForm.svelte';
	import ExerciseForm from './ExerciseForm.svelte';
	import ImageForm from './ImageForm.svelte';
	import TableForm from './TableForm.svelte';
	import TitleForm from './TitleForm.svelte';
	import TwoColumnsForm from './TwoColumnsForm.svelte';

	interface Props {
		session: EditorSession;
		form: SlideForm;
	}
	let { session, form }: Props = $props();

	const uid = $props.id();
	const kinds: SlideType[] = ['title', 'bullets', 'code', 'image', 'table', 'twoColumns', 'background', 'exercise'];
	const set = (f: Form) => session.setForm(f);
</script>

<div class="panel">
	<header>
		<div>
			<p class="t-eyebrow eyebrow">{t.editor.panel.eyebrow(session.selected + 1, session.slideCountNow)}</p>
			<h2 class="t-h3">{form.type === 'exercise' && form.heading ? `${t.editor.types.exercise} · ${form.heading}` : t.editor.types[form.type]}</h2>
		</div>
		<div class="type">
			<label class="t-label-s" for="{uid}-type">{t.editor.panel.changeType}</label>
			<select id="{uid}-type" title={t.editor.panel.changeTypeHint} value={form.type} onchange={(e) => session.convertType(e.currentTarget.value as SlideType)}>
				{#each kinds as k (k)}<option value={k}>{t.editor.types[k]}</option>{/each}
			</select>
		</div>
	</header>

	{#if form.type === 'title'}
		<TitleForm {form} onchange={set} />
	{:else if form.type === 'bullets'}
		<BulletsForm {form} onchange={set} />
	{:else if form.type === 'code'}
		<CodeForm {form} onchange={set} />
	{:else if form.type === 'image'}
		<ImageForm {form} {session} onchange={set} />
	{:else if form.type === 'table'}
		<TableForm {form} onchange={set} />
	{:else if form.type === 'twoColumns'}
		<TwoColumnsForm {form} onchange={set} />
	{:else if form.type === 'background'}
		<BackgroundForm {form} {session} onchange={set} />
	{:else}
		{#key session.selected}
			<ExerciseForm {session} {form} onchange={set} />
		{/key}
	{/if}

	<button type="button" class="md" onclick={() => (session.slideAsMarkdown = true)}>{t.editor.panel.editMarkdown}</button>
</div>

<style>
	.panel {
		display: flex;
		flex-direction: column;
		gap: var(--space-5);
	}
	header {
		display: flex;
		align-items: flex-start;
		justify-content: space-between;
		gap: var(--space-4);
	}
	.eyebrow {
		color: var(--color-text-muted);
	}
	.type {
		display: flex;
		flex-direction: column;
		align-items: flex-end;
		gap: 4px;
	}
	select {
		height: 40px;
		padding: 0 var(--space-3);
		border: var(--border-width-default) solid var(--color-border-strong);
		border-radius: var(--radius-md);
		background: var(--color-bg-surface);
		font: 600 15px/20px var(--font-sans);
	}
	.md {
		align-self: flex-start;
		padding: 8px 10px;
		border: 0;
		border-radius: var(--radius-sm);
		background: none;
		color: var(--color-text-action);
		font: 700 14px/20px var(--font-sans);
		cursor: pointer;
	}
	.md:hover {
		background: var(--color-bg-selected);
	}
</style>
