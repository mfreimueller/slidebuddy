<script lang="ts">
	import { t } from '#lib/i18n/index.svelte.js';
	import Icon from './Icon.svelte';
	import { chipLayout, CHIP_FONT_PX, fitFactor, openSummary, wallLayout } from '#lib/results.js';
	import type { Exercise, TeacherRunState } from '#lib/types.js';

	interface Props {
		exercise: Exercise;
		/** Run of the preceding exercise slide; undefined = never started. */
		run: TeacherRunState | undefined;
		exerciseIndex: number;
		online: number;
	}
	let { exercise, run, exerciseIndex, online }: Props = $props();

	const entry = $derived(run?.exercises.find((e) => e.id === exercise.id));
	const dist = $derived(entry?.distribution);
	const revealed = $derived(run?.phase === 'revealed');
	const pct = (n: number, total: number) => (total === 0 ? 0 : Math.round((n / total) * 100));
	const wall = $derived(dist?.kind === 'open' ? wallLayout(dist.texts) : undefined);
	const layout = $derived(dist?.kind === 'text' ? chipLayout(dist.groups) : undefined);

	// Shrink the results so that all result blocks of the slide fit above its bottom padding.
	let root = $state<HTMLElement>();
	let factor = $state(1);
	let natural = $state(0);
	$effect(() => {
		const el = root;
		const section = el?.closest('section');
		if (!el || !section) return;
		const fit = () => {
			const all = [...section.querySelectorAll<HTMLElement>('[data-exercise] > .results')];
			for (const r of all) ro.observe(r);
			const needed = all.reduce((s, r) => s + r.offsetHeight, 0);
			const first = section.querySelector<HTMLElement>('[data-exercise]');
			// Rects are scaled by the stage transform; offsetHeight is not.
			const zoom = section.offsetHeight ? section.getBoundingClientRect().height / section.offsetHeight : 1;
			const top = first ? (first.getBoundingClientRect().top - section.getBoundingClientRect().top) / zoom : 0;
			const bottomPad = parseFloat(getComputedStyle(section).paddingBottom) || 0;
			const available = section.clientHeight - bottomPad - top - 12 * Math.max(0, all.length - 1);
			factor = fitFactor(available, needed);
			natural = el.offsetHeight;
		};
		const ro = new ResizeObserver(fit);
		ro.observe(section);
		ro.observe(el);
		fit();
		return () => ro.disconnect();
	});
</script>

<div
	class="results"
	bind:this={root}
	style:transform={factor < 1 ? `scale(${factor})` : undefined}
	style:transform-origin="top left"
	style:margin-bottom={factor < 1 ? `${natural * (factor - 1)}px` : undefined}
>
	{#if !run}
		<p class="state">{t.results.notStarted}</p>
	{:else if run.phase === 'open'}
		<p class="state">{t.results.comingIn} <strong class="num">{run.answeredBy}</strong> {t.results.ofTotal(Math.max(online, run.answeredBy))}</p>
	{:else if dist && (entry?.answered ?? 0) === 0}
		<p class="prompt">{exercise.type === 'mc' ? exercise.question : exercise.type === 'text' || exercise.type === 'open' ? exercise.prompt : exercise.description || exercise.title}</p>
		<p class="state">{t.results.noAnswers}</p>
	{:else if dist?.kind === 'mc'}
		{@const total = dist.options.reduce((s, o) => s + o.count, 0)}
		<p class="prompt">{exercise.type === 'mc' ? exercise.question : exercise.title}</p>
		<ul>
			{#each dist.options as o, i}
				{@const ok = revealed && o.correct}
				<li class:ok>
					<span class="key">{#if ok}<Icon name="check" size={26} />{:else}{String.fromCharCode(65 + i)}{/if}</span>
					<span class="text">
						{o.text}
						{#if ok}<em class="verdict">{t.results.correct}</em>{/if}
					</span>
					<span class="bar" aria-hidden="true"><span style:width="{pct(o.count, total)}%"></span></span>
					<span class="count"><strong class="num">{o.count}</strong> {pct(o.count, total)}%</span>
				</li>
			{/each}
		</ul>
	{:else if dist?.kind === 'text'}
		<p class="prompt">{exercise.type === 'text' ? exercise.prompt : exercise.title}</p>
		<p class="summary">
			<span><strong class="num">{dist.correctCount}</strong> {t.results.correctCount}</span>
			<span><strong class="num">{dist.wrongCount}</strong> {t.results.wrongCount}</span>
		</p>
		<ul class="chips">
			{#each layout?.chips ?? [] as g (g.answer)}
				{@const ok = revealed && g.correct}
				<li class="chip" class:ok style:font-size="{CHIP_FONT_PX[g.tier]}px">
					{#if ok}<Icon name="check" size={Math.round(CHIP_FONT_PX[g.tier] * 0.8)} />{/if}
					<span class="answer">{g.answer}</span>
					{#if ok}<span class="sr">{t.results.correct}</span>{/if}
					<span class="times"><span aria-hidden="true">×</span>{g.count}<span class="sr"> {t.results.times}</span></span>
				</li>
			{/each}
			{#if layout?.more}
				<li class="chip more">{layout.more}</li>
			{/if}
		</ul>
	{:else if dist?.kind === 'open'}
		<p class="prompt wrap">{exercise.type === 'open' ? exercise.prompt : exercise.title}</p>
		<p class="summary"><span><strong class="num">{openSummary(dist.input, dist.count, online)}</strong></span></p>
		{#if dist.input === 'text'}
			<ul class="wall">
				{#each wall?.cards ?? [] as t, i (i)}
					<li class="card">{t}</li>
				{/each}
				{#if wall?.more}
					<li class="card more">{wall.more}</li>
				{/if}
			</ul>
		{/if}
	{:else if dist?.kind === 'parsons'}
		<p class="prompt">{exercise.type === 'parsons' ? exercise.description || exercise.title : exercise.title}</p>
		<p class="summary">
			<span><strong class="num">{dist.correctCount}</strong> {t.results.fullyCorrect(entry?.answered ?? 0)}</span>
			<span><strong class="num">{Math.round(dist.averageScore * 100)}%</strong> {t.results.average}</span>
		</p>
	{/if}
</div>

<style>
	.results {
		display: flex;
		flex-direction: column;
		gap: 12px;
		grid-column: 1 / -1;
		font-family: var(--font-sans);
		color: var(--color-text-primary);
		text-align: left;
	}
	.state {
		margin: 0;
		font: 500 30px/40px var(--font-sans);
		color: var(--color-text-muted);
	}
	.prompt {
		margin: 0;
		font: 600 24px/32px var(--font-sans);
	}
	.results ul {
		display: flex;
		flex-direction: column;
		gap: 10px;
		margin: 0;
		padding: 0;
		list-style: none;
	}
	.results li {
		display: flex;
		align-items: center;
		gap: 20px;
		margin: 0;
		padding: 10px 18px;
		border: 2px solid var(--color-border-default);
		border-radius: 14px;
		background: var(--color-bg-surface);
	}
	.results li.ok {
		border-color: var(--color-border-correct);
		background: var(--color-bg-correct);
	}
	.key {
		display: grid;
		place-items: center;
		flex-shrink: 0;
		width: 44px;
		height: 44px;
		border-radius: 10px;
		background: var(--color-bg-subtle);
		font: 700 24px/1 var(--font-mono);
	}
	li.ok .key {
		background: var(--color-bg-correct-strong);
		color: #fff;
	}
	.text {
		flex: 1 1 0;
		min-width: 0;
		font: 400 24px/30px var(--font-mono);
		/* Option labels wrap, never truncate. */
		overflow-wrap: anywhere;
	}
	.verdict {
		display: block;
		color: var(--color-text-correct);
		font: 700 14px/18px var(--font-sans);
		letter-spacing: 0.08em;
		text-transform: uppercase;
	}
	.bar {
		flex: 0 0 300px;
		height: 18px;
		border-radius: 999px;
		background: var(--color-bg-subtle);
		overflow: hidden;
	}
	.bar span {
		display: block;
		height: 100%;
		border-radius: 999px;
		background: var(--color-bg-chart-neutral);
	}
	li.ok .bar span {
		background: var(--color-bg-correct-strong);
	}
	.count {
		flex: 0 0 110px;
		text-align: right;
		color: var(--color-text-muted);
		font: 400 18px/24px var(--font-sans);
	}
	.num {
		color: var(--color-text-primary);
		font: 700 34px/40px var(--font-mono);
	}
	.summary {
		display: flex;
		gap: 40px;
		margin: 0;
		color: var(--color-text-secondary);
		font: 400 22px/30px var(--font-sans);
	}
	.results ul.chips {
		flex-direction: row;
		flex-wrap: wrap;
		align-items: center;
		gap: 10px 12px;
	}
	.results li.chip {
		gap: 10px;
		padding: 6px 16px;
		border-radius: 999px;
		line-height: 1.25;
		max-width: 100%;
	}
	.chip .answer {
		font-family: var(--font-mono);
		overflow-wrap: anywhere;
	}
	.chip .times {
		color: var(--color-text-muted);
		font: 700 0.8em/1 var(--font-mono);
	}
	.chip.ok :global(svg) {
		flex-shrink: 0;
		color: var(--color-text-correct);
	}
	.results li.more {
		border-style: dashed;
		background: transparent;
		color: var(--color-text-muted);
		font-size: 22px;
	}
	.wrap {
		white-space: pre-line;
	}
	.results ul.wall {
		flex-direction: row;
		flex-wrap: wrap;
		align-items: stretch;
		gap: 10px 12px;
	}
	.results li.card {
		display: -webkit-box;
		-webkit-box-orient: vertical;
		-webkit-line-clamp: 4;
		line-clamp: 4;
		overflow: hidden;
		flex: 1 1 280px;
		max-width: 100%;
		box-sizing: border-box;
		padding: 12px 18px;
		border-radius: 14px;
		font: 400 24px/30px var(--font-sans);
		white-space: pre-line;
		overflow-wrap: anywhere;
	}
	.results li.card.more {
		flex: 0 0 auto;
		align-items: center;
	}
	.sr {
		position: absolute;
		width: 1px;
		height: 1px;
		overflow: hidden;
		clip-path: inset(50%);
		white-space: nowrap;
	}
</style>
