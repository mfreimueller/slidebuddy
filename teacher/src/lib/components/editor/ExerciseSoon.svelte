<script lang="ts">
	import type { ExerciseForm } from '#lib/editor/forms.js';
	import { t } from '#lib/i18n/index.svelte.js';
	import Button from '../Button.svelte';

	interface Props {
		form: ExerciseForm;
		onmarkdown: () => void;
	}
	let { form, onmarkdown }: Props = $props();
</script>

<div class="soon">
	<h3 class="t-label-l">{t.editor.exercise.soonTitle}</h3>
	<p class="t-body-m">{t.editor.exercise.soonText}</p>
	<p class="t-body-s count">{t.editor.exercise.count(form.exercises.length)}</p>
	<Button variant="secondary" onclick={onmarkdown}>{t.editor.exercise.openMarkdown}</Button>
</div>

<style>
	.soon {
		display: flex;
		flex-direction: column;
		align-items: flex-start;
		gap: var(--space-3);
		padding: var(--space-6);
		border: var(--border-width-thin) dashed var(--color-border-strong);
		border-radius: var(--radius-lg);
		background: var(--color-bg-surface);
	}
	.count {
		color: var(--color-text-muted);
	}
</style>
