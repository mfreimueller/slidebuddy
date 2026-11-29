<script lang="ts">
	import { mount, unmount, type Snippet } from 'svelte';
	import ExercisePreview from './ExercisePreview.svelte';
	import ResultsView from './ResultsView.svelte';
	import SlideView from './SlideView.svelte';
	import { t } from '#lib/i18n/index.svelte.js';
	import { onlineCount } from '#lib/presenting.js';
	import type { TeacherDeckResponse, TeacherPresentationState } from '#lib/types.js';

	interface Props {
		deck: TeacherDeckResponse;
		state: TeacherPresentationState;
		slide: number;
		/** Extra content on the slide canvas (e.g. the join card). Marp slides only. */
		overlay?: Snippet;
		/** Thumbnails skip live decorations such as the progress bar. */
		thumbnail?: boolean;
	}
	let { deck, state, slide, overlay: extra, thumbnail = false }: Props = $props();

	const current = $derived(deck.slides[slide - 1]);
	const online = $derived(onlineCount(state.participants));

	const esc = (s: string) => s.replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]!);

	function headingOf(html: string): string {
		const el = new DOMParser().parseFromString(html, 'text/html').querySelector('h1, h2, h3');
		const text = el?.textContent?.trim() ?? '';
		// "Quick Check: The TDD Cycle" -> "The TDD Cycle"
		return text.includes(':') ? text.slice(text.indexOf(':') + 1).trim() : text;
	}

	// A dashboard slide shows the results of the exercise slide right before it.
	const source = $derived(current?.kind === 'dashboard' ? deck.slides[slide - 2] : undefined);
	const sourceRun = $derived(source ? state.runs.find((r) => r.slide === source.index) : undefined);
	const run = $derived(current?.kind === 'exercise' ? state.runs.find((r) => r.slide === slide) : sourceRun);

	const html = $derived.by(() => {
		if (!current) return '';
		if (current.kind !== 'dashboard') return current.html;
		const exercises = source?.exercises ?? [];
		const meta = sourceRun
			? `<p style="margin:0 0 12px;font:700 15px/18px sans-serif;letter-spacing:.08em;text-transform:uppercase;color:#5b6178">${esc(t.results.meta(sourceRun.answeredBy, Math.max(online, sourceRun.answeredBy)))}</p>`
			: '';
		// Same wrapper as Marp's own output, so the deck theme styles it like any other slide.
		const theme = /data-theme="([^"]*)"/.exec(source?.html ?? '')?.[1] ?? '';
		const lang = /data-lang="([^"]*)"/.exec(source?.html ?? '')?.[1] ?? '';
		return (
			`<svg data-marpit-svg="" viewBox="0 0 1280 720"><foreignObject width="1280" height="720">` +
			`<section data-results="" data-theme="${esc(theme)}" lang="${esc(lang)}" data-size="16:9" style="--theme:${esc(theme)};">` +
			`<h2>${esc(t.results.heading(headingOf(source?.html ?? '')))}</h2>${meta}` +
			exercises.map((_, k) => `<div data-exercise="${k}"></div>`).join('') +
			`</section></foreignObject></svg>`
		);
	});

	function mountExercise(el: HTMLElement, k: number): () => void {
		const isResults = current?.kind === 'dashboard';
		const exercise = (isResults ? source : current)?.exercises[k];
		if (!exercise) return () => {};
		const instance = isResults
			? mount(ResultsView, {
					target: el,
					// Getters keep the mounted view reactive to the 2 s poll without remounting it.
					props: {
						exercise,
						exerciseIndex: k,
						get run() {
							return sourceRun;
						},
						get online() {
							return online;
						}
					}
				})
			: mount(ExercisePreview, { target: el, props: { exercise, n: k + 1 } });
		return () => void unmount(instance);
	}

	const answered = $derived(run?.answeredBy ?? 0);
	const pctDone = $derived(online === 0 ? 0 : Math.min(100, Math.round((answered / online) * 100)));
</script>

<SlideView {html} css={deck.css} {mountExercise} label={thumbnail ? t.common.slide(slide) : undefined}>
	{#snippet overlay()}
		{#if current?.kind === 'exercise' && !thumbnail}
			<span class="badge" class:live={run?.phase === 'open'}>
				{#if run?.phase === 'open'}<i aria-hidden="true"></i>{t.results.answerNow}
				{:else if run}{run.phase === 'closed' ? t.results.closed : t.results.revealed}
				{:else}{t.common.exercises(current.exercises.length)}{/if}
			</span>
			{#if run?.phase === 'open'}
				<div class="progress">
					<div class="track" role="progressbar" aria-valuemin="0" aria-valuemax={online} aria-valuenow={answered}>
						<span style:width="{pctDone}%"></span>
					</div>
					<p><strong>{answered}</strong> {t.results.ofAnswered(online)}</p>
				</div>
			{/if}
		{:else if current?.kind === 'slide' && extra}
			{@render extra()}
		{/if}
	{/snippet}
</SlideView>

<style>
	.badge {
		position: absolute;
		/* On the heading row, left of the deck theme's logo (top right): the space under the heading is the exercise content. */
		top: 68px;
		right: 120px;
		display: inline-flex;
		align-items: center;
		gap: 10px;
		padding: 8px 20px;
		border-radius: 999px;
		background: var(--color-bg-subtle);
		color: var(--color-text-secondary);
		font: 600 18px/22px var(--font-sans);
	}
	.badge.live {
		background: var(--color-bg-live);
		color: var(--color-text-live);
	}
	.badge i {
		width: 12px;
		height: 12px;
		border-radius: 50%;
		background: var(--color-status-live);
	}
	.progress {
		position: absolute;
		right: 110px;
		bottom: 36px;
		left: 56px;
		display: flex;
		align-items: center;
		gap: 24px;
	}
	.track {
		flex: 1;
		height: 18px;
		border-radius: 999px;
		background: var(--color-bg-subtle);
		overflow: hidden;
	}
	.track span {
		display: block;
		height: 100%;
		border-radius: 999px;
		background: var(--color-bg-primary);
		transition: width 0.4s;
	}
	.progress p {
		margin: 0;
		color: var(--color-text-secondary);
		font: 400 26px/32px var(--font-sans);
	}
	.progress strong {
		color: var(--color-text-primary);
		font: 700 44px/48px var(--font-mono);
	}
</style>
