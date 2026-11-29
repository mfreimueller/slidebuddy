<script lang="ts">
	import { withApiOrigin } from '#lib/assets.js';
	import { untrack } from 'svelte';
	import { answeredCount, exerciseStatus, isFilled, normalizePayload, hasUnsavedChanges, timeText } from '#lib/exercise.js';
	import Badge from './Badge.svelte';
	import Button from './Button.svelte';
	import Icon from './Icon.svelte';
	import McTask from './McTask.svelte';
	import OpenTask from './OpenTask.svelte';
	import ParsonsTask from './ParsonsTask.svelte';
	import TextTask from './TextTask.svelte';
	import Verdict from './Verdict.svelte';
	import type { AnswerPayload, PublicExercise, StudentSlideResponse, SubmitAnswersResponse } from '#lib/types.js';

	interface Props {
		slide: StudentSlideResponse;
		onsubmit: (answers: { exerciseId: string; payload: AnswerPayload }[]) => Promise<SubmitAnswersResponse | void>;
	}
	let { slide, onsubmit }: Props = $props();

	// The slide html holds the heading and `<div data-exercise="k">` mount points. Split it there:
	// html parts are rendered as prose, each marker becomes the matching exercise component.
	type Part = { kind: 'html'; html: string } | { kind: 'ex'; k: number };
	const parts = $derived.by<Part[]>(() => {
		const doc = new DOMParser().parseFromString(withApiOrigin(slide.html), 'text/html');
		const section = doc.querySelector('section');
		const out: Part[] = [];
		let buf = '';
		for (const el of Array.from(section?.children ?? [])) {
			const k = el.getAttribute('data-exercise');
			if (k !== null) {
				if (buf) out.push({ kind: 'html', html: buf });
				buf = '';
				out.push({ kind: 'ex', k: Number(k) });
			} else {
				buf += el.outerHTML;
			}
		}
		if (buf) out.push({ kind: 'html', html: buf });
		return out;
	});

	const exercises = $derived(slide.exercises ?? []);
	const phase = $derived(slide.run?.phase ?? null);
	const open = $derived(phase === 'open');
	const revealed = $derived(phase === 'revealed');
	const mine = $derived(slide.mine ?? {});

	// Drafts live here (the viewer keys this component by slide), so polls never reset them.
	let drafts = $state<Record<string, AnswerPayload>>(untrack(() => ({ ...Object.fromEntries(Object.entries(slide.mine ?? {}).map(([id, a]) => [id, a.payload])) })));
	let sending = $state(false);
	let error = $state<string | null>(null);

	const ids = $derived(exercises.map((ex) => ex.id));
	const minePayloads = $derived(Object.fromEntries(Object.entries(mine).map(([id, a]) => [id, a.payload])));
	// Filled-in answers, submitted or not: the drafts while open, what the server has afterwards.
	const answered = $derived(answeredCount(ids, open ? drafts : minePayloads));
	// What the server last accepted from this student (own submits update it at once).
	let saved = $state<Record<string, AnswerPayload>>(untrack(() => Object.fromEntries(Object.entries(slide.mine ?? {}).map(([id, a]) => [id, a.payload]))));
	let hasSubmitted = $state(untrack(() => Object.keys(slide.mine ?? {}).length > 0));
	let submittedAt = $state<string | null>(null);
	const unsaved = $derived(hasUnsavedChanges(ids, drafts, saved));
	const status = $derived(exerciseStatus({ open, submitted: hasSubmitted, unsaved }));
	const submittedTime = $derived(timeText(submittedAt));

	/** Open: what the student is editing. Otherwise: what the server has. */
	const shown = (id: string): AnswerPayload | undefined => (open ? drafts[id] : mine[id]?.payload);

	function set(id: string, payload: AnswerPayload) {
		drafts[id] = payload;
	}

	async function submit() {
		sending = true;
		error = null;
		try {
			const answers = exercises
				.map((ex) => ({ exerciseId: ex.id, payload: drafts[ex.id] }))
				.filter((a): a is { exerciseId: string; payload: AnswerPayload } => isFilled(a.payload))
				.map((a) => ({ ...a, payload: normalizePayload(a.payload) }));
			const res = await onsubmit(answers);
			saved = Object.fromEntries(answers.map((a) => [a.exerciseId, a.payload]));
			hasSubmitted = true;
			submittedAt = res?.submittedAt ?? null;
		} catch (err) {
			error = err instanceof Error ? err.message : 'Something went wrong.';
		} finally {
			sending = false;
		}
	}

	const typeLabel = (ex: PublicExercise) =>
		ex.type === 'open' ? (ex.input === 'none' ? 'Discussion' : 'Open question') : { mc: 'Multiple choice', text: 'Text answer', parsons: 'Parsons puzzle' }[ex.type];
</script>

<div class="exercise">
	{#each parts as part, n (n)}
		{#if part.kind === 'html'}
			<div class="prose">{@html part.html}</div>
		{:else}
			{@const ex = exercises[part.k]}
			{#if ex}
				{@const own = mine[ex.id]}
				{@const sol = slide.solutions?.[ex.id]}
				<section class="block" aria-label={ex.title}>
					<p class="t-eyebrow eyebrow">{part.k + 1} of {exercises.length} · {typeLabel(ex)}</p>
					<div class="heading">
						<h3 class="t-h3" class:prompt={ex.type === 'open'}>
							{ex.type === 'mc' ? ex.question : ex.type === 'text' || ex.type === 'open' ? ex.prompt : ex.description || ex.title}
						</h3>
						{#if ex.type === 'open'}
							{#if revealed && !own}<span class="none">No answer</span>{/if}
						{:else if revealed}
							{#if own && own.score !== undefined}
								<Verdict score={own.score} correct={own.correct === true} />
							{:else}
								<span class="none">No answer</span>
							{/if}
						{/if}
					</div>
					{#if ex.type === 'mc'}
						{@const d = shown(ex.id)}
						<McTask
							options={ex.options}
							value={d?.type === 'mc' ? d.choice : null}
							readonly={!open}
							correctIndex={sol?.type === 'mc' ? sol.correctIndex : undefined}
							onchange={(choice) => set(ex.id, { type: 'mc', choice })}
						/>
					{:else if ex.type === 'text'}
						{@const d = shown(ex.id)}
						<TextTask
							value={d?.type === 'text' ? d.answer : ''}
							readonly={!open}
							accepted={sol?.type === 'text' ? sol.accepted : undefined}
							correct={revealed && own ? own.correct === true : undefined}
							onchange={(answer) => set(ex.id, { type: 'text', answer })}
						/>
					{:else if ex.type === 'open'}
						{@const d = shown(ex.id)}
						<OpenTask
							input={ex.input}
							text={d?.type === 'open' ? (d.text ?? '') : ''}
							done={d?.type === 'open' && d.done === true}
							placeholder={ex.placeholder}
							readonly={!open}
							onchange={(v) => set(ex.id, { type: 'open', ...v })}
						/>
					{:else}
						{@const d = shown(ex.id)}
						<ParsonsTask
							lines={ex.lines}
							value={d?.type === 'parsons' ? d.order : null}
							readonly={!open}
							solutionOrder={sol?.type === 'parsons' ? sol.order : undefined}
							onchange={(order) => set(ex.id, { type: 'parsons', order })}
						/>
					{/if}
				</section>
			{/if}
		{/if}
	{/each}

	<div class="footer">
		{#if open}
			<p class="count">{answered} of {exercises.length} answered.</p>
			<div class="status" aria-live="polite">
				{#if status === 'unsaved'}
					<p class="unsaved">You have unsaved changes. Update your answers to send them.</p>
				{:else if status === 'submitted'}
					<p class="submitted">
						<Badge tone="correct"><Icon name="check" size={14} />{submittedTime ? `Submitted at ${submittedTime}` : 'Submitted'}</Badge>
						<span>You can still change your answers until your teacher closes the exercise.</span>
					</p>
				{:else}
					<p class="hint">You can change your answers until your teacher closes the exercise.</p>
				{/if}
			</div>
			{#if error}<p class="error" role="alert">{error}</p>{/if}
			<Button size="l" block loading={sending} disabled={answered === 0} onclick={submit}>
				{hasSubmitted ? 'Update answers' : 'Submit answers'}
			</Button>
		{:else if phase === 'closed'}
			<p class="count">{answered} of {exercises.length} answered.</p>
			<p class="wait" role="status" aria-live="polite">
				<Icon name="hourglass" size={18} />
				<span>
					Closed — waiting for your teacher to reveal the answers.{hasSubmitted ? ' Your answers were received.' : ''}
				</span>
			</p>
			<Button size="l" block disabled>Update answers</Button>
		{:else if phase === null}
			<p class="wait" role="status">
				<Icon name="lock" size={18} />
				<span>This exercise was skipped, so it can’t be answered.</span>
			</p>
		{/if}
	</div>
</div>

<style>
	.exercise {
		display: flex;
		flex-direction: column;
		gap: var(--space-6);
	}
	.prose :global(h1),
	.prose :global(h2) {
		font: 700 26px/32px var(--font-sans);
		letter-spacing: -0.005em;
		margin: 0;
	}
	.prose :global(p) {
		font: 400 16px/24px var(--font-sans);
		margin: 0;
	}
	.block {
		display: flex;
		flex-direction: column;
		gap: var(--space-3);
	}
	.eyebrow {
		color: var(--color-text-muted);
	}
	.heading {
		display: flex;
		align-items: flex-start;
		justify-content: space-between;
		gap: var(--space-3);
	}
	.prompt {
		white-space: pre-line;
	}
	.none {
		color: var(--color-text-muted);
		font: 600 13px/16px var(--font-sans);
		white-space: nowrap;
	}
	.footer {
		display: flex;
		flex-direction: column;
		gap: var(--space-3);
	}
	.count,
	.status p {
		margin: 0;
		color: var(--color-text-muted);
		font: 400 14px/20px var(--font-sans);
	}
	.submitted {
		display: flex;
		flex-wrap: wrap;
		align-items: center;
		gap: var(--space-2) var(--space-3);
	}
	.unsaved {
		display: flex;
		align-items: center;
		gap: var(--space-2);
		color: var(--color-text-secondary);
	}
	.wait {
		display: flex;
		align-items: center;
		gap: var(--space-3);
		padding: var(--space-4);
		border-radius: var(--radius-md);
		background: var(--color-bg-subtle);
		color: var(--color-text-secondary);
	}
	.error {
		color: var(--color-text-danger);
		font: 400 14px/20px var(--font-sans);
	}
</style>
