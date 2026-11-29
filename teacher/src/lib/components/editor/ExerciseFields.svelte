<script lang="ts">
	import {
		HERRINGS_MAX,
		MC_MAX,
		MC_MIN,
		PARSONS_MAX,
		TEXT_MAX,
		codeLines,
		type ExerciseValue
	} from '#lib/editor/exercises.js';
	import { t } from '#lib/i18n/index.svelte.js';
	import TextArea from '../TextArea.svelte';
	import TextField from '../TextField.svelte';
	import AnswerRows from './AnswerRows.svelte';
	import CodeLines from './CodeLines.svelte';

	interface Props {
		value: ExerciseValue;
		onchange: (value: ExerciseValue) => void;
	}
	let { value, onchange }: Props = $props();

	const e = $derived(t.editor.exercise);
	const uid = $props.id();
	const list = (v: unknown): string[] => (Array.isArray(v) ? v.map((x) => (typeof x === 'string' ? x : '')) : []);
	const text = (v: unknown): string => (typeof v === 'string' ? v : '');
	const patch = (p: ExerciseValue) => onchange({ ...value, ...p });

	function setInput(input: 'text' | 'none') {
		if (value.input === input) return;
		const next: ExerciseValue = { ...value, input };
		if (input === 'none') delete next.placeholder;
		onchange(next);
	}
	function setPlaceholder(p: string) {
		const next: ExerciseValue = { ...value };
		if (p === '') delete next.placeholder;
		else next.placeholder = p;
		onchange(next);
	}
</script>

{#if value.type === 'mc'}
	<TextArea label={e.question} rows={2} bind:value={() => text(value.question), (question) => patch({ question })} />
	<AnswerRows
		label={e.answers}
		rows={list(value.options)}
		correct={typeof value.correctIndex === 'number' ? value.correctIndex : -1}
		min={MC_MIN}
		max={MC_MAX}
		rowLabel={e.answerN}
		removeLabel={e.removeAnswer}
		markLabel={e.markCorrect}
		addLabel={e.addAnswer}
		onchange={(options, correct) => patch({ options, ...(correct !== undefined ? { correctIndex: correct } : {}) })}
	/>
{:else if value.type === 'text'}
	<TextArea label={e.prompt} rows={2} bind:value={() => text(value.prompt), (prompt) => patch({ prompt })} />
	<AnswerRows
		label={e.accepted}
		hint={e.acceptedHint}
		rows={list(value.accepted)}
		min={1}
		max={TEXT_MAX}
		mono
		rowLabel={e.acceptedN}
		removeLabel={e.removeAnswer}
		addLabel={e.addAnswer}
		onchange={(accepted) => patch({ accepted })}
	/>
	<label class="check">
		<input type="checkbox" checked={value.caseSensitive === true} onchange={(ev) => patch({ caseSensitive: ev.currentTarget.checked })} />
		{e.caseSensitive}
	</label>
{:else if value.type === 'parsons'}
	<TextArea label={e.task} rows={2} bind:value={() => text(value.description), (description) => patch({ description })} />
	<CodeLines
		label={e.solution}
		hint={e.solutionHint}
		lines={codeLines(value.solution)}
		max={PARSONS_MAX}
		lineLabel={e.lineN}
		removeLabel={e.removeLine}
		addLabel={e.addLine}
		paste
		onchange={(solution) => patch({ solution })}
	/>
	<CodeLines
		label={e.herrings}
		hint={e.herringsHint}
		lines={codeLines(value.redHerrings)}
		max={HERRINGS_MAX}
		lineLabel={e.herringN}
		removeLabel={e.removeHerring}
		addLabel={e.addHerring}
		onchange={(redHerrings) => patch({ redHerrings })}
	/>
{:else if value.type === 'open'}
	<TextArea label={e.question} rows={3} bind:value={() => text(value.prompt), (prompt) => patch({ prompt })} />
	<div class="group">
		<span class="label" id="{uid}-in">{e.input}</span>
		<div class="seg" role="group" aria-labelledby="{uid}-in">
			<button type="button" aria-pressed={value.input !== 'none'} onclick={() => setInput('text')}>{e.inputText}</button>
			<button type="button" aria-pressed={value.input === 'none'} onclick={() => setInput('none')}>{e.inputDiscussion}</button>
		</div>
		<p class="hint">{e.inputHint}</p>
	</div>
	{#if value.input !== 'none'}
		<TextField label={e.placeholder} bind:value={() => text(value.placeholder), setPlaceholder} />
	{/if}
{/if}

<style>
	.check {
		display: flex;
		align-items: center;
		gap: var(--space-2);
		font: 500 15px/20px var(--font-sans);
	}
	.check input {
		width: 18px;
		height: 18px;
		margin: 0;
		accent-color: var(--color-bg-primary);
	}
	.group {
		display: flex;
		flex-direction: column;
		gap: 6px;
	}
	.label {
		font: 700 14px/18px var(--font-sans);
	}
	.hint {
		margin: 0;
		color: var(--color-text-muted);
		font: 400 13px/18px var(--font-sans);
	}
	.seg {
		display: inline-flex;
		align-self: flex-start;
		padding: 2px;
		border: var(--border-width-thin) solid var(--color-border-default);
		border-radius: var(--radius-full);
		background: var(--color-bg-surface);
	}
	.seg button {
		padding: 6px 14px;
		border: 0;
		border-radius: var(--radius-full);
		background: none;
		color: var(--color-text-muted);
		font: 700 14px/18px var(--font-sans);
		cursor: pointer;
	}
	.seg button[aria-pressed='true'] {
		background: var(--color-bg-selected);
		color: var(--color-text-info);
	}
</style>
