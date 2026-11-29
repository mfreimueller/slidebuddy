<script lang="ts">
	import type { NewSlideKind } from '#lib/editor/session.svelte.js';
	import { t } from '#lib/i18n/index.svelte.js';
	import Button from '../Button.svelte';
	import Dialog from '../Dialog.svelte';

	interface Props {
		open: boolean;
		/** Slide number (1-based) the new slide gets. */
		position: number;
		onpick: (kind: NewSlideKind) => void;
	}
	let { open = $bindable(), position, onpick }: Props = $props();

	const kinds: NewSlideKind[] = ['title', 'bullets', 'code', 'image', 'table', 'twoColumns', 'background', 'exercise', 'markdown'];
	const label = (k: NewSlideKind) => (k === 'markdown' ? t.editor.types.markdown : t.editor.types[k === 'numbered' ? 'bullets' : k]);
	const description = (k: NewSlideKind) => t.editor.newSlide.descriptions[k === 'numbered' ? 'bullets' : k];

	function pick(k: NewSlideKind) {
		open = false;
		onpick(k);
	}
</script>

<Dialog bind:open title={t.editor.newSlide.title} width={680}>
	<p class="t-body-m intro">{t.editor.newSlide.introAt(position)}</p>
	<ul class="cards">
		{#each kinds as k (k)}
			<li>
				<button type="button" onclick={() => pick(k)}>
					<span class="t-label-m">{label(k)}</span>
					<span class="t-body-s desc">{description(k)}</span>
				</button>
			</li>
		{/each}
	</ul>
	<div class="actions"><Button variant="secondary" onclick={() => (open = false)}>{t.common.cancel}</Button></div>
</Dialog>

<style>
	.intro {
		color: var(--color-text-muted);
	}
	.cards {
		display: grid;
		grid-template-columns: repeat(3, minmax(0, 1fr));
		gap: var(--space-3);
		margin: 0;
		padding: 0;
		list-style: none;
	}
	.cards button {
		display: flex;
		flex-direction: column;
		gap: 4px;
		width: 100%;
		height: 100%;
		min-height: 96px;
		padding: var(--space-4);
		border: var(--border-width-default) solid var(--color-border-strong);
		border-radius: var(--radius-md);
		background: var(--color-bg-surface);
		text-align: left;
		cursor: pointer;
	}
	.cards button:hover {
		border-color: var(--color-border-selected);
		background: var(--color-bg-selected);
	}
	.desc {
		color: var(--color-text-muted);
	}
	.actions {
		display: flex;
		justify-content: flex-end;
	}
	@media (max-width: 720px) {
		.cards {
			grid-template-columns: repeat(2, minmax(0, 1fr));
		}
	}
</style>
