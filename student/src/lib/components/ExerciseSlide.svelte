<script lang="ts">
	import { withApiOrigin } from '#lib/assets.js';
	import { untrack } from 'svelte';
	import { answeredCount, exerciseStatus, isFilled, normalizePayload, hasUnsavedChanges, timeText } from '#lib/exercise.js';
	import { selfCheck as checkAnswer } from '#lib/selfcheck.js';
	import { ApiError } from '#lib/api.js';
	import { errorText, t } from '#lib/i18n/index.svelte.js';
	import Badge from './Badge.svelte';
	import Button from './Button.svelte';
	import Icon from './Icon.svelte';
	import McTask from './McTask.svelte';
	import OpenTask from './OpenTask.svelte';
	import ParsonsTask from './ParsonsTask.svelte';
	import TextTask from './TextTask.svelte';
	import Verdict from './Verdict.svelte';
	import type { AnswerPayload, OwnAnswer, PublicExercise, StudentSlideResponse, SubmitAnswersResponse } from '#lib/types.js';

	interface Props {
		slide: StudentSlideResponse;
		onsubmit?: (answers: { exerciseId: string; payload: AnswerPayload }[]) => Promise<SubmitAnswersResponse | void>;
		/** Public deck view: statement and options only, no answer fields, plus a note that exercises are answered in class. */
		readOnly?: boolean;
		/**
		 * Review self-study: answer, Check, see the verdict and the solution from `slide.solutions`. Everything stays in this
		 * component's state, nothing is sent. Open tasks only have their Done toggle / text field.
		 */
		selfCheck?: boolean;
	}
	let { slide, onsubmit, readOnly = false, selfCheck = false }: Props = $props();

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
	// Self-check: 'answering' -> 'checked' (Check) or 'solution' (Show solution) -> back with Try again.
	let selfPhase = $state<'answering' | 'checked' | 'solution'>('answering');
	const phase = $derived(slide.run?.phase ?? null);
	const open = $derived(selfCheck ? selfPhase === 'answering' : phase === 'open');
	const revealed = $derived(selfCheck ? selfPhase !== 'answering' : phase === 'revealed');

	// Drafts live here (the viewer keys this component by slide), so polls never reset them.
	let drafts = $state<Record<string, AnswerPayload>>(untrack(() => ({ ...Object.fromEntries(Object.entries(slide.mine ?? {}).map(([id, a]) => [id, a.payload])) })));
	let sending = $state(false);
	let error = $state<string | null>(null);

	const ids = $derived(exercises.map((ex) => ex.id));
	const minePayloads = $derived(Object.fromEntries(Object.entries(slide.mine ?? {}).map(([id, a]) => [id, a.payload])));
	// Filled-in answers, submitted or not: the drafts while open, what the server has afterwards.
	const answered = $derived(answeredCount(ids, open ? drafts : minePayloads));
	// What the server last accepted from this student (own submits update it at once).
	let saved = $state<Record<string, AnswerPayload>>(untrack(() => Object.fromEntries(Object.entries(slide.mine ?? {}).map(([id, a]) => [id, a.payload]))));
	let hasSubmitted = $state(untrack(() => Object.keys(slide.mine ?? {}).length > 0));
	let submittedAt = $state<string | null>(null);
	const unsaved = $derived(hasUnsavedChanges(ids, drafts, saved));
	const status = $derived(exerciseStatus({ open, submitted: hasSubmitted, unsaved }));
	const submittedTime = $derived(timeText(submittedAt));

	/** Open: what the student is editing. Otherwise: what the server has (self-check: always the drafts). */
	const shown = (id: string): AnswerPayload | undefined => (open || selfCheck ? drafts[id] : mine[id]?.payload);

	// Self-check verdicts, only once checked; `open` exercises never get one.
	const gradable = $derived(exercises.filter((ex) => ex.type !== 'open'));
	const gradableAnswered = $derived(answeredCount(gradable.map((ex) => ex.id), drafts));
	const selfMine = $derived.by<Record<string, OwnAnswer>>(() => {
		if (!selfCheck || selfPhase === 'answering') return {};
		const out: Record<string, OwnAnswer> = {};
		for (const ex of exercises) {
			const d = drafts[ex.id];
			if (!d || !isFilled(d)) continue;
			const v = checkAnswer(ex, slide.solutions?.[ex.id], normalizePayload(d));
			if (v) out[ex.id] = { payload: d, score: v.score, correct: v.correct };
		}
		return out;
	});

	const mine = $derived<Record<string, OwnAnswer>>(selfCheck ? selfMine : (slide.mine ?? {}));

	function check() {
		// A Parsons board nobody touched is answered with the order as shown.
		for (const ex of exercises) if (ex.type === 'parsons' && !drafts[ex.id]) drafts[ex.id] = { type: 'parsons', order: ex.lines.map((l) => l.id) };
		selfPhase = 'checked';
	}
	function showSolution() {
		selfPhase = 'solution';
	}
	function tryAgain() {
		drafts = {};
		selfPhase = 'answering';
	}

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
			const res = await onsubmit?.(answers);
			saved = Object.fromEntries(answers.map((a) => [a.exerciseId, a.payload]));
			hasSubmitted = true;
			submittedAt = res?.submittedAt ?? null;
		} catch (err) {
			// The drafts stay as typed; only the message differs from the generic "too many attempts".
			error = err instanceof ApiError && err.code === 'RATE_LIMITED' ? t.exercise.tooFast : errorText(err);
		} finally {
			sending = false;
		}
	}

	// One exercise per slide: no counter, the slide heading becomes a small line above.
	const single = $derived(exercises.length === 1);

	const typeLabel = (ex: PublicExercise) =>
		ex.type === 'open'
			? ex.input === 'none'
				? t.exercise.typeDiscussion
				: t.exercise.typeOpen
			: { mc: t.exercise.typeMc, text: t.exercise.typeText, parsons: t.exercise.typeParsons }[ex.type];
</script>

{#snippet verdict(ex: PublicExercise, own: OwnAnswer | undefined)}
	{#if selfCheck}
		{#if ex.type !== 'open' && own && own.score !== undefined}<Verdict score={own.score} correct={own.correct === true} />{/if}
	{:else if ex.type === 'open'}
		{#if revealed && !own}<span class="none">{t.exercise.noAnswer}</span>{/if}
	{:else if revealed}
		{#if own && own.score !== undefined}
			<Verdict score={own.score} correct={own.correct === true} />
		{:else}
			<span class="none">{t.exercise.noAnswer}</span>
		{/if}
	{/if}
{/snippet}

<div class="exercise" class:single>
	{#each parts as part, n (n)}
		{#if part.kind === 'html'}
			<div class="prose">{@html part.html}</div>
		{:else}
			{@const ex = exercises[part.k]}
			{#if ex}
				{@const own = mine[ex.id]}
				{@const sol = slide.solutions?.[ex.id]}
				<section class="block" aria-label={ex.title}>
					<div class="eyebrowrow">
						<p class="t-eyebrow eyebrow">{single ? typeLabel(ex) : t.exercise.eyebrow(part.k + 1, exercises.length, typeLabel(ex))}</p>
						{#if single}{@render verdict(ex, own)}{/if}
					</div>
					<div class="heading">
						<h3 class="t-h3" class:prompt={ex.type === 'open'}>
							{ex.type === 'mc' ? ex.question : ex.type === 'text' || ex.type === 'open' ? ex.prompt : ex.description || ex.title}
						</h3>
						{#if !single}{@render verdict(ex, own)}{/if}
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
					{:else if readOnly && (ex.type === 'text' || ex.type === 'open')}
						<!-- The statement above is all there is to read; an empty field would look answerable. -->
					{:else if ex.type === 'text'}
						{@const d = shown(ex.id)}
						<TextTask
							value={d?.type === 'text' ? d.answer : ''}
							readonly={!open}
							accepted={sol?.type === 'text' ? (selfCheck ? sol.accepted.slice(0, 1) : sol.accepted) : undefined}
							acceptedLabel={selfCheck ? t.selfCheck.correctAnswer : undefined}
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

	<div class="footer" class:bar={open && !selfCheck}>
		{#if selfCheck}
			{#if gradable.length > 0}
				{#if selfPhase === 'answering'}
					<Button size="l" block disabled={gradableAnswered === 0} onclick={check}>{t.selfCheck.check}</Button>
					<Button variant="secondary" size="l" block onclick={showSolution}>{t.selfCheck.showSolution}</Button>
				{:else}
					<Button variant="secondary" size="l" block onclick={tryAgain}>{t.selfCheck.tryAgain}</Button>
				{/if}
				<p class="count">{t.selfCheck.note}</p>
			{/if}
		{:else if readOnly}
			<p class="wait" role="note">
				<Icon name="lock" size={18} />
				<span>{t.exercise.readOnlyNote}</span>
			</p>
		{:else if open}
			{#if !single}<p class="count">{t.exercise.answered(answered, exercises.length)}</p>{/if}
			<div class="status" aria-live="polite">
				{#if status === 'unsaved'}
					<p class="unsaved">{t.exercise.unsaved}</p>
				{:else if status === 'submitted'}
					<p class="submitted">
						<Badge tone="correct"><Icon name="check" size={14} />{submittedTime ? t.exercise.submittedAt(submittedTime) : t.exercise.submitted}</Badge>
						<span>{t.exercise.canChangeSubmitted}</span>
					</p>
				{:else}
					<p class="hint">{t.exercise.canChange}</p>
				{/if}
			</div>
			{#if error}<p class="error" role="alert">{error}</p>{/if}
			<Button size="l" block loading={sending} disabled={answered === 0} onclick={submit}>
				{hasSubmitted ? t.exercise.updateAnswers : t.exercise.submitAnswers}
			</Button>
		{:else if phase === 'closed'}
			<p class="count">{t.exercise.answered(answered, exercises.length)}</p>
			<p class="wait" role="status" aria-live="polite">
				<Icon name="hourglass" size={18} />
				<span>
					{t.exercise.closedWaiting}{hasSubmitted ? ` ${t.exercise.answersReceived}` : ''}
				</span>
			</p>
			<Button size="l" block disabled>{t.exercise.updateAnswers}</Button>
		{:else if phase === null}
			<p class="wait" role="status">
				<Icon name="lock" size={18} />
				<span>{t.exercise.skipped}</span>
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
	.eyebrowrow {
		display: flex;
		align-items: center;
		justify-content: space-between;
		gap: var(--space-3);
	}
	/* One exercise: the slide heading is only a small line above the task. */
	.single .prose :global(h1),
	.single .prose :global(h2) {
		font: 600 14px/20px var(--font-sans);
		letter-spacing: 0;
		color: var(--color-text-muted);
	}
	.single {
		gap: var(--space-4);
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
	/* On a phone the submit bar stays at the bottom while the run is open, above the new-slide notice. */
	@media (max-width: 899px) {
		.footer.bar {
			position: sticky;
			bottom: var(--notice-h, 0px);
			z-index: 5;
			margin-inline: calc(var(--space-5) * -1);
			padding: var(--space-3) var(--space-5) max(var(--space-3), env(safe-area-inset-bottom));
			border-top: var(--border-width-thin) solid var(--color-border-default);
			background: var(--color-bg-page);
		}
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
