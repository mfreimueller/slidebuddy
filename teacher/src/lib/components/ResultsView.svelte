<script lang="ts">
	import Icon from './Icon.svelte';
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
	const GROUPS_SHOWN = 6;
</script>

<div class="results">
	{#if !run}
		<p class="state">Not started</p>
	{:else if run.phase === 'open'}
		<p class="state">Answers are coming in… <strong class="num">{run.answeredBy}</strong> of {Math.max(online, run.answeredBy)}</p>
	{:else if dist && (entry?.answered ?? 0) === 0}
		<p class="prompt">{exercise.type === 'mc' ? exercise.question : exercise.type === 'text' ? exercise.prompt : exercise.description || exercise.title}</p>
		<p class="state">No answers</p>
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
						{#if ok}<em class="verdict">Correct</em>{/if}
					</span>
					<span class="bar" aria-hidden="true"><span style:width="{pct(o.count, total)}%"></span></span>
					<span class="count"><strong class="num">{o.count}</strong> {pct(o.count, total)}%</span>
				</li>
			{/each}
		</ul>
	{:else if dist?.kind === 'text'}
		<p class="prompt">{exercise.type === 'text' ? exercise.prompt : exercise.title}</p>
		<p class="summary">
			<span><strong class="num">{dist.correctCount}</strong> correct</span>
			<span><strong class="num">{dist.wrongCount}</strong> wrong</span>
		</p>
		<ul>
			{#each dist.groups.slice(0, GROUPS_SHOWN) as g}
				{@const ok = revealed && g.correct}
				<li class:ok>
					<span class="text mono">
						{g.answer}
						{#if ok}<em class="verdict"><Icon name="check" size={18} /> Correct</em>{/if}
					</span>
					<span class="count"><strong class="num">{g.count}</strong></span>
				</li>
			{/each}
			{#if dist.groups.length > GROUPS_SHOWN}
				<li class="more">+ {dist.groups.length - GROUPS_SHOWN} more answers</li>
			{/if}
		</ul>
	{:else if dist?.kind === 'parsons'}
		<p class="prompt">{exercise.type === 'parsons' ? exercise.description || exercise.title : exercise.title}</p>
		<p class="summary">
			<span><strong class="num">{dist.correctCount}</strong> of {entry?.answered ?? 0} fully correct</span>
			<span><strong class="num">{Math.round(dist.averageScore * 100)}%</strong> average score</span>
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
	.text.mono {
		font-size: 22px;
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
	.more {
		color: var(--color-text-muted);
		font-size: 18px;
	}
</style>
