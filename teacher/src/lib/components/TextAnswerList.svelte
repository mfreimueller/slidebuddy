<script lang="ts">
	import { t } from '#lib/i18n/index.svelte.js';
	import { sortGroups } from '#lib/results.js';
	import type { TeacherDeckResponse, TeacherPresentationState } from '#lib/types.js';

	interface Props {
		deck: TeacherDeckResponse;
		state: TeacherPresentationState;
	}
	let { deck, state }: Props = $props();

	// Complete list of free-text answers per exercise; the projector only shows the top ones.
	const items = $derived(
		deck.slides.flatMap((s) => {
			const run = state.runs.find((r) => r.slide === s.index);
			if (!run) return [];
			return s.exercises.flatMap((ex) => {
				const dist = run.exercises.find((e) => e.id === ex.id)?.distribution;
				if (ex.type !== 'text' || dist?.kind !== 'text') return [];
				return [{ id: ex.id, slide: s.index, prompt: ex.prompt, groups: sortGroups(dist.groups), correct: run.phase === 'revealed' }];
			});
		})
	);
</script>

{#if items.length > 0}
	<section class="card">
		<h2 class="t-h3">{t.textAnswers.title}</h2>
		<p class="t-body-s muted">{t.textAnswers.subtitle}</p>
		{#each items as it (it.id)}
			<h3 class="t-label-m">{t.textAnswers.heading(it.slide, it.prompt)}</h3>
			{#if it.groups.length === 0}
				<p class="t-body-s muted">{t.textAnswers.none}</p>
			{:else}
				<ul class="answers">
					{#each it.groups as g (g.answer)}
						<li>
							<span class="a">{g.answer}{#if it.correct && g.correct}<span class="ok"> {t.textAnswers.correct}</span>{/if}</span>
							<span class="n">×{g.count}</span>
						</li>
					{/each}
				</ul>
			{/if}
		{/each}
	</section>
{/if}

<style>
	.answers {
		max-height: 260px;
		margin: 8px 0 16px;
		padding: 0;
		overflow-y: auto;
		list-style: none;
	}
	li {
		display: flex;
		justify-content: space-between;
		gap: 16px;
		padding: 4px 0;
		border-bottom: 1px solid var(--color-border-default);
	}
	.a {
		font-family: var(--font-mono);
		overflow-wrap: anywhere;
	}
	.n {
		flex-shrink: 0;
		font-family: var(--font-mono);
		font-weight: 700;
	}
	.ok {
		color: var(--color-text-correct);
		font-family: var(--font-sans);
	}
</style>
