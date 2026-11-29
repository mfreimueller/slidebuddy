<script lang="ts">
	import { codeLines, promptOf, seededShuffle, typeOf, type ExerciseValue } from '#lib/editor/exercises.js';
	import type { ExerciseEntry } from '#lib/editor/forms.js';
	import { t } from '#lib/i18n/index.svelte.js';

	interface Props {
		entries: ExerciseEntry[];
		heading: string;
	}
	let { entries, heading }: Props = $props();

	const x = $derived(t.exercise);
	const options = (v: ExerciseValue) => (Array.isArray(v.options) ? v.options.map((o) => (typeof o === 'string' ? o : '')) : []);
	const lines = (v: ExerciseValue, i: number) =>
		seededShuffle([...codeLines(v.solution), ...codeLines(v.redHerrings)], `${String(v.title)}:${i}`);
	function kind(v: ExerciseValue): string {
		const type = typeOf(v);
		if (type === 'open') return v.input === 'none' ? x.kindDiscussion : x.kindOpen;
		return type === 'mc' ? x.kindMc : type === 'text' ? x.kindText : type === 'parsons' ? x.kindParsons : '';
	}
</script>

<div class="phone" role="group" aria-label={t.editor.preview.phoneLabel}>
	<div class="screen">
		{#if heading}<h3>{heading}</h3>{/if}
		{#each entries as entry, i (i)}
			{@const v = entry.value}
			{@const type = typeOf(v)}
			<article>
				<p class="eyebrow">{i + 1} · {kind(v)}</p>
				{#if promptOf(v)}<p class="prompt">{promptOf(v)}</p>{/if}
				{#if type === 'mc'}
					<ul>
						{#each options(v) as o, k (k)}
							<li><span class="key">{String.fromCharCode(65 + k)}</span><span class="txt">{o}</span></li>
						{/each}
					</ul>
				{:else if type === 'text'}
					<div class="field">{x.typeAnswer}</div>
				{:else if type === 'open'}
					<div class="field">{v.input === 'none' ? x.discuss : typeof v.placeholder === 'string' && v.placeholder ? v.placeholder : x.writeAnswer}</div>
				{:else if type === 'parsons'}
					<ul>
						{#each lines(v, i) as l, k (k)}
							<li class="code"><span class="txt">{l.code}</span></li>
						{/each}
					</ul>
				{/if}
			</article>
		{:else}
			<p class="none">{t.editor.preview.phoneEmpty}</p>
		{/each}
	</div>
</div>
<p class="note">{t.editor.preview.phoneNote}</p>

<style>
	.phone {
		align-self: center;
		width: min(100%, 360px);
		padding: 10px;
		border: 2px solid var(--color-border-strong);
		border-radius: 28px;
		background: var(--color-bg-surface);
	}
	.screen {
		display: flex;
		flex-direction: column;
		gap: var(--space-5);
		min-height: 420px;
		max-height: 640px;
		padding: var(--space-4);
		overflow-y: auto;
		border-radius: 18px;
		background: var(--color-bg-page);
		color: var(--color-text-primary);
		font-family: var(--font-sans);
	}
	h3 {
		margin: 0;
		font: 700 18px/24px var(--font-sans);
	}
	article {
		display: flex;
		flex-direction: column;
		gap: var(--space-3);
		padding: var(--space-4);
		border: var(--border-width-thin) solid var(--color-border-default);
		border-radius: var(--radius-lg);
		background: var(--color-bg-surface);
	}
	.eyebrow {
		margin: 0;
		color: var(--color-text-muted);
		font: 700 12px/16px var(--font-sans);
		letter-spacing: 0.08em;
		text-transform: uppercase;
	}
	.prompt {
		margin: 0;
		font: 500 16px/22px var(--font-sans);
		white-space: pre-line;
		overflow-wrap: anywhere;
	}
	ul {
		display: flex;
		flex-direction: column;
		gap: var(--space-2);
		margin: 0;
		padding: 0;
		list-style: none;
	}
	li {
		display: flex;
		align-items: center;
		gap: var(--space-3);
		padding: 8px 12px;
		border: 2px solid var(--color-border-default);
		border-radius: 12px;
		background: var(--color-bg-surface);
		font: 400 15px/20px var(--font-sans);
	}
	li.code {
		font-family: var(--font-mono);
		font-size: 14px;
	}
	.txt {
		min-width: 0;
		overflow-wrap: anywhere;
	}
	.key {
		display: grid;
		flex: none;
		place-items: center;
		width: 28px;
		height: 28px;
		border-radius: 6px;
		background: var(--color-bg-subtle);
		font: 700 14px/1 var(--font-mono);
	}
	.field {
		padding: 10px 12px;
		border: 2px dashed var(--color-border-strong);
		border-radius: 12px;
		color: var(--color-text-subtle);
		font: 400 15px/20px var(--font-sans);
	}
	.none,
	.note {
		margin: 0;
		color: var(--color-text-muted);
		font: 400 13px/18px var(--font-sans);
		text-align: center;
	}
</style>
