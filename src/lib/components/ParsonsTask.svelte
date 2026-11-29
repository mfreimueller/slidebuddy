<script lang="ts">
	import { untrack } from 'svelte';
	import { dndzone } from 'svelte-dnd-action';
	import Button from './Button.svelte';
	import type { PublicLine } from '#lib/types.js';

	interface Props {
		description: string;
		lines: PublicLine[];
		answered: boolean;
		onsubmit: (order: string[]) => Promise<void>;
	}
	let { description, lines, answered, onsubmit }: Props = $props();

	// Copy once: the component is keyed by exercise id, and later polls must never
	// reset the order the student is building.
	let items = $state<PublicLine[]>(untrack(() => lines.map((l) => ({ ...l }))));
	let sending = $state(false);
	let error = $state<string | null>(null);

	function handleSort(e: CustomEvent<{ items: PublicLine[] }>) {
		items = e.detail.items;
	}

	async function submit(e: SubmitEvent) {
		e.preventDefault();
		sending = true;
		error = null;
		try {
			await onsubmit(items.map((l) => l.id));
		} catch (err) {
			error = err instanceof Error ? err.message : 'Something went wrong.';
		} finally {
			sending = false;
		}
	}
</script>

<form onsubmit={submit} novalidate>
	{#if description}<p class="description">{description}</p>{/if}
	<p class="hint">Drag the lines into the right order. Not every line belongs in the solution.</p>
	<div
		class="lines"
		use:dndzone={{ items, flipDurationMs: 150, dropTargetStyle: { outline: '2px dashed var(--color-bg-primary)' } }}
		onconsider={handleSort}
		onfinalize={handleSort}
	>
		{#each items as item (item.id)}
			<div class="line" style:padding-left="{12 + item.indent * 22}px">
				<span class="grip" aria-hidden="true">⠿</span>
				<code>{item.code}</code>
			</div>
		{/each}
	</div>
	{#if error}<p class="error" role="alert">{error}</p>{/if}
	<Button type="submit" block loading={sending}>{answered ? 'Update answer' : 'Submit answer'}</Button>
	{#if answered}
		<p class="received" role="status">✓ Answer received — you can change it until your teacher closes the task.</p>
	{/if}
</form>

<style>
	form {
		display: flex;
		flex-direction: column;
		gap: 14px;
	}
	.description {
		font-size: 16px;
		font-weight: 600;
	}
	.hint {
		color: var(--color-text-muted);
		font-size: 13px;
	}
	.lines {
		display: flex;
		flex-direction: column;
		gap: 6px;
	}
	.line {
		display: flex;
		align-items: center;
		gap: 10px;
		padding: 10px 12px;
		border: var(--border-width-default) solid var(--color-border-strong);
		border-radius: var(--radius-md);
		background: var(--color-bg-surface);
		cursor: grab;
		touch-action: none;
	}
	.grip {
		color: var(--color-text-muted);
		font-size: 12px;
		flex-shrink: 0;
	}
	code {
		font-family: var(--font-mono);
		font-size: 13px;
		white-space: pre-wrap;
		word-break: break-all;
	}
	.error {
		color: var(--color-text-danger);
		font-size: 13px;
	}
	.received {
		color: var(--color-text-correct);
		font-size: 13px;
	}
</style>
