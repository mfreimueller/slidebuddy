<script lang="ts">
	import { tick } from 'svelte';
	import Icon from '../Icon.svelte';
	import {
		MAX_EXERCISES_PER_SLIDE,
		newExercise,
		summarise,
		validateSlide,
		type ExerciseValue
	} from '#lib/editor/exercises.js';
	import type { ExerciseForm } from '#lib/editor/forms.js';
	import type { EditorSession } from '#lib/editor/session.svelte.js';
	import { t } from '#lib/i18n/index.svelte.js';
	import TextField from '../TextField.svelte';
	import ExerciseCard from './ExerciseCard.svelte';
	import FormatField from './FormatField.svelte';
	import NotesField from './NotesField.svelte';

	interface Props {
		session: EditorSession;
		form: ExerciseForm;
		onchange: (form: ExerciseForm) => void;
	}
	let { session, form, onchange }: Props = $props();

	const uid = $props.id();
	const e = $derived(t.editor.exercise);
	const checks = $derived(validateSlide(form.exercises));
	const all = $derived([...checks.perExercise.flat(), ...checks.slide]);
	const serverErrors = $derived(session.renderErrors.filter((x) => x.slide === session.selected + 1).map((x) => x.message));
	const validity = $derived(serverErrors.length > 0 ? ({ state: 'errors' } as const) : summarise(all));
	const full = $derived(form.exercises.length >= MAX_EXERCISES_PER_SLIDE);
	const several = $derived(form.exercises.length > MAX_EXERCISES_PER_SLIDE);

	// Expanded cards by position; the first one (or the only one) is open until the teacher decides.
	let openMap = $state<Record<number, boolean>>({});
	const isOpen = (i: number) => openMap[i] ?? (i === 0 || form.exercises.length === 1);
	const snapshot = () => form.exercises.map((_, i) => isOpen(i));
	function setOpen(flags: boolean[]) {
		openMap = Object.fromEntries(flags.map((f, i) => [i, f]));
	}

	function setValue(i: number, value: ExerciseValue) {
		onchange({ ...form, exercises: form.exercises.map((x, k) => (k === i ? { value, raw: x.raw } : x)) });
	}

	async function add() {
		if (full) return;
		const n = form.exercises.length;
		const flags = snapshot();
		onchange({ ...form, exercises: [...form.exercises, { value: newExercise('mc', e.defaultTitle(n + 1)), raw: null }] });
		setOpen([...flags, true]);
		await tick();
		document.getElementById(`${uid}-card-${n}`)?.querySelector<HTMLElement>('input, textarea')?.focus();
	}

	function remove(i: number) {
		const flags = snapshot();
		flags.splice(i, 1);
		setOpen(flags);
		onchange({ ...form, exercises: form.exercises.filter((_, k) => k !== i) });
	}

	async function move(i: number, delta: -1 | 1) {
		const j = i + delta;
		if (j < 0 || j >= form.exercises.length) return;
		const next = form.exercises.slice();
		[next[i], next[j]] = [next[j]!, next[i]!];
		const flags = snapshot();
		[flags[i], flags[j]] = [flags[j]!, flags[i]!];
		setOpen(flags);
		onchange({ ...form, exercises: next });
		await tick();
		document.getElementById(`${uid}-card-${j}`)?.querySelector<HTMLElement>(`button[aria-label="${delta < 0 ? e.moveUp(j + 1) : e.moveDown(j + 1)}"]`)?.focus();
	}
</script>

<div class="top">
	<span
		class="badge"
		class:err={validity.state === 'errors'}
		class:hint={validity.state === 'hints'}
		role="status"
		aria-label={e.status}
	>
		<Icon name={validity.state === 'valid' ? 'check' : 'more'} size={14} />
		{validity.state === 'valid' ? e.valid : validity.state === 'hints' ? e.hints(validity.n) : e.errors}
	</span>
</div>

<TextField label={e.heading} bind:value={() => form.heading, (heading) => onchange({ ...form, heading })} />
<FormatField label={e.intro} multiline rows={2} value={form.intro} oninput={(intro) => onchange({ ...form, intro })} />

{#if serverErrors.length > 0}
	<div class="server" role="alert">
		<strong>{e.serverErrors}</strong>
		{#each serverErrors as m (m)}<p>{m}</p>{/each}
	</div>
{/if}

{#if several}
	<div class="tooMany" role="alert">
		<p>{e.issues.tooMany(form.exercises.length)}</p>
		<p class="splitHint">{e.splitHint}</p>
		<button type="button" class="split" onclick={() => session.splitExerciseSlide()}>{e.split}</button>
	</div>
{/if}

<div class="cards" role="list" aria-label={e.listLabel}>
	{#each form.exercises as entry, i (i)}
		<div id="{uid}-card-{i}" role="listitem">
			<ExerciseCard
				n={i + 1}
				count={form.exercises.length}
				value={entry.value}
				issues={checks.perExercise[i] ?? []}
				open={isOpen(i)}
				single={form.exercises.length === 1}
				ontoggle={() => setOpen(snapshot().map((f, k) => (k === i ? !f : f)))}
				onchange={(v) => setValue(i, v)}
				onmove={(d) => move(i, d)}
				onremove={() => remove(i)}
			/>
		</div>
	{/each}
	{#if form.exercises.length === 0}<p class="empty">{e.noExercises}</p>{/if}
</div>

{#if form.exercises.length === 0}
	<div class="addrow">
		<button type="button" class="add" onclick={add}>
			{e.add}
			<Icon name="plus" size={16} />
		</button>
	</div>
{/if}

<NotesField notes={form.notes} onchange={(notes) => onchange({ ...form, notes })} />

<style>
	.top {
		display: flex;
		justify-content: flex-end;
	}
	.badge {
		display: inline-flex;
		align-items: center;
		gap: 4px;
		padding: 3px 10px;
		border-radius: var(--radius-full);
		background: var(--color-bg-correct);
		color: var(--color-text-correct);
		font: 700 13px/18px var(--font-sans);
	}
	.badge.hint {
		background: var(--color-bg-partial);
		color: var(--color-text-partial);
	}
	.badge.err {
		background: var(--color-bg-incorrect);
		color: var(--color-text-incorrect);
	}
	.cards {
		display: flex;
		flex-direction: column;
		gap: var(--space-3);
	}
	.empty,
	.hint {
		margin: 0;
		color: var(--color-text-muted);
		font: 400 14px/20px var(--font-sans);
	}
	.server,
	.tooMany {
		margin: 0;
		padding: var(--space-3) var(--space-4);
		border-radius: var(--radius-md);
		font: 400 14px/20px var(--font-sans);
	}
	.server {
		background: var(--color-bg-incorrect);
		color: var(--color-text-incorrect);
	}
	.tooMany {
		background: var(--color-bg-incorrect);
		color: var(--color-text-incorrect);
		display: flex;
		flex-direction: column;
		align-items: flex-start;
		gap: var(--space-2);
	}
	.tooMany p {
		margin: 0;
	}
	.split {
		padding: 8px 14px;
		border: var(--border-width-default) solid var(--color-border-strong);
		border-radius: var(--radius-md);
		background: var(--color-bg-surface);
		color: var(--color-text-action);
		font: 700 15px/20px var(--font-sans);
		cursor: pointer;
	}
	.split:hover {
		background: var(--color-bg-selected);
	}
	.addrow {
		display: flex;
		flex-wrap: wrap;
		align-items: center;
		gap: var(--space-3);
	}
	.add {
		display: inline-flex;
		align-items: center;
		gap: 6px;
		padding: 8px 14px;
		border: var(--border-width-default) dashed var(--color-border-strong);
		border-radius: var(--radius-md);
		background: none;
		color: var(--color-text-action);
		font: 700 15px/20px var(--font-sans);
		cursor: pointer;
	}
	.add:hover:not(:disabled) {
		background: var(--color-bg-selected);
	}
	.add:disabled {
		color: var(--color-text-subtle);
		cursor: default;
	}
</style>
