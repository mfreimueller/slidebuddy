<script lang="ts">
	import { t } from '#lib/i18n/index.svelte.js';
	import Icon from './Icon.svelte';
	import type { Exercise } from '#lib/types.js';

	interface Props {
		exercise: Exercise;
		/** 1-based position on the slide, for the eyebrow. */
		n: number;
	}
	let { exercise, n }: Props = $props();

	const SHOWN_LINES = 4;
	const kindLabel = (ex: Exercise) =>
		ex.type === 'open'
			? ex.input === 'none'
				? t.exercise.kindDiscussion
				: t.exercise.kindOpen
			: { mc: t.exercise.kindMc, text: t.exercise.kindText, parsons: t.exercise.kindParsons }[ex.type];

	// Deterministic scramble so the projector never shows the solution order.
	function scrambled<T>(items: T[], seed: string): T[] {
		let h = 2166136261;
		for (const ch of seed) h = Math.imul(h ^ ch.charCodeAt(0), 16777619);
		return items
			.map((item, i) => ({ item, key: Math.imul(h ^ (i + 1), 2654435761) >>> 0 }))
			.sort((a, b) => a.key - b.key)
			.map((x) => x.item);
	}

	const lines = $derived(
		exercise.type === 'parsons' ? scrambled([...exercise.solution, ...exercise.redHerrings], exercise.id) : []
	);
</script>

<div class="exercise">
	<p class="eyebrow">{n} · {kindLabel(exercise)}</p>
	{#if exercise.type === 'mc'}
		<p class="prompt">{exercise.question}</p>
		<ul>
			{#each exercise.options as option, i}
				<li class="mono"><span class="key">{String.fromCharCode(65 + i)}</span><span>{option}</span></li>
			{/each}
		</ul>
	{:else if exercise.type === 'text'}
		<p class="prompt">{exercise.prompt}</p>
		<div class="field" aria-hidden="true">{t.exercise.typeAnswer}</div>
	{:else if exercise.type === 'open'}
		<p class="prompt wrap">{exercise.prompt}</p>
		<div class="field" aria-hidden="true">
			{exercise.input === 'none' ? t.exercise.discuss : (exercise.placeholder ?? t.exercise.writeAnswer)}
		</div>
	{:else}
		<p class="prompt">{exercise.description || exercise.title}</p>
		<ul>
			{#each lines.slice(0, SHOWN_LINES) as line}
				<li class="mono line"><Icon name="grip" size={22} /><span class="code" style:padding-left="{line.indent * 24}px">{line.code}</span></li>
			{/each}
			{#if lines.length > SHOWN_LINES}
				<li class="mono line more">{t.exercise.moreLines(lines.length - SHOWN_LINES)}</li>
			{/if}
		</ul>
	{/if}
</div>

<style>
	.exercise {
		display: flex;
		flex-direction: column;
		gap: 14px;
		min-width: 0;
		color: var(--color-text-primary);
		font-family: var(--font-sans);
		text-align: left;
	}
	.wrap {
		white-space: pre-line;
	}
	.eyebrow {
		margin: 0;
		color: var(--color-text-muted);
		font: 700 15px/18px var(--font-sans);
		letter-spacing: 0.08em;
		text-transform: uppercase;
	}
	.prompt {
		margin: 0;
		font: 500 24px/32px var(--font-sans);
	}
	.exercise ul {
		display: flex;
		flex-direction: column;
		gap: 10px;
		margin: 0;
		padding: 0;
		list-style: none;
	}
	.exercise li {
		display: flex;
		align-items: center;
		gap: 14px;
		margin: 0;
		padding: 10px 16px;
		border: 2px solid var(--color-border-default);
		border-radius: 14px;
		background: var(--color-bg-surface);
	}
	.mono {
		font: 400 24px/32px var(--font-mono);
	}
	.key {
		display: grid;
		place-items: center;
		width: 40px;
		height: 40px;
		border-radius: 8px;
		background: var(--color-bg-subtle);
		font: 700 22px/1 var(--font-mono);
	}
	.line {
		color: var(--color-text-primary);
		font-size: 22px;
		white-space: nowrap;
		overflow: hidden;
		text-overflow: ellipsis;
	}
	.line :global(svg) {
		color: var(--color-text-subtle);
	}
	.code {
		overflow: hidden;
		text-overflow: ellipsis;
	}
	.more {
		color: var(--color-text-muted);
	}
	.field {
		padding: 16px 20px;
		border: 2px dashed var(--color-border-strong);
		border-radius: 14px;
		color: var(--color-text-subtle);
		font: 400 24px/32px var(--font-sans);
	}
</style>
