<script lang="ts">
	import { onMount } from 'svelte';
	import { api } from '#lib/api.js';
	import { openAnswersSlide } from '#lib/presenting.js';
	import type { OpenAnswersResponse, TeacherDeckResponse, TeacherPresentationState } from '#lib/types.js';

	interface Props {
		presentationId: number;
		deck: TeacherDeckResponse;
		ps: TeacherPresentationState;
	}
	let { presentationId, deck, ps }: Props = $props();

	const POLL_MS = 2000;
	const slide = $derived(openAnswersSlide(deck.slides, ps.currentSlide, ps.runs));

	let data = $state<OpenAnswersResponse | null>(null);
	let failed = $state(false);

	// Names are shown here only (teacher's control panel); refreshed at the presentation poll cadence.
	onMount(() => {
		let stopped = false;
		let timer: ReturnType<typeof setTimeout> | undefined;
		async function tick() {
			const n = slide;
			if (n === null) data = null;
			else {
				try {
					const res = await api<OpenAnswersResponse>(`/teacher/presentations/${presentationId}/open-answers?slide=${n}`);
					if (slide === n) data = res;
					failed = false;
				} catch {
					failed = true;
				}
			}
			if (!stopped) timer = setTimeout(() => void tick(), POLL_MS);
		}
		void tick();
		return () => {
			stopped = true;
			clearTimeout(timer);
		};
	});

	const shown = $derived(slide === null ? [] : (data?.exercises ?? []).filter((e) => e.slide === slide));
	const time = (iso: string) => new Date(iso).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
</script>

{#if slide !== null}
	<section class="card">
		<h2 class="t-h3">Open answers</h2>
		<p class="t-body-s muted">Slide {slide}. Names are shown only here, never on the projector. Newest first.</p>
		{#if failed}<p class="t-body-s muted" role="status">Could not refresh. Retrying…</p>{/if}
		{#each shown as ex (ex.exerciseId)}
			<h3 class="t-label-m prompt">{ex.title}</h3>
			<p class="t-body-s muted prompt">{ex.prompt}</p>
			<p class="t-body-s count" aria-live="polite">
				{ex.input === 'none' ? `${ex.answers.length} done` : `${ex.answers.length} ${ex.answers.length === 1 ? 'answer' : 'answers'}`}
			</p>
			{#if ex.answers.length === 0}
				<p class="t-body-s muted">No answers yet.</p>
			{:else}
				<ul class="answers">
					{#each ex.answers as a, i (a.name + a.submittedAt + i)}
						<li>
							<span class="who">{a.name} <time class="muted" datetime={a.submittedAt}>{time(a.submittedAt)}</time></span>
							{#if a.text !== undefined}<span class="text">{a.text}</span>{:else}<span class="done">Done ✓</span>{/if}
						</li>
					{/each}
				</ul>
			{/if}
			{#if ex.missing.length > 0}
				<details class="missing">
					<summary>No answer yet ({ex.missing.length})</summary>
					<p class="t-body-s">{ex.missing.join(', ')}</p>
				</details>
			{/if}
		{/each}
	</section>
{/if}

<style>
	.muted {
		color: var(--color-text-muted);
	}
	.prompt {
		margin: 0;
		white-space: pre-line;
	}
	.count {
		margin: 0;
		font-weight: 700;
	}
	.answers {
		max-height: 320px;
		margin: 4px 0 8px;
		padding: 0;
		overflow-y: auto;
		list-style: none;
	}
	li {
		display: flex;
		flex-direction: column;
		gap: 2px;
		padding: 8px 0;
		border-bottom: 1px solid var(--color-border-default);
	}
	.who {
		font: 700 14px/20px var(--font-sans);
	}
	.who time {
		font-weight: 400;
		margin-left: 6px;
	}
	.text {
		white-space: pre-line;
		overflow-wrap: anywhere;
	}
	.done {
		color: var(--color-text-correct);
		font-weight: 600;
	}
	.missing summary {
		cursor: pointer;
		font: 600 14px/20px var(--font-sans);
	}
	.missing p {
		margin: 6px 0 0;
		overflow-wrap: anywhere;
	}
</style>
