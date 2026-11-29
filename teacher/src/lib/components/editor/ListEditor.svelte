<script lang="ts">
	import { tick } from 'svelte';
	import Icon from '../Icon.svelte';
	import { flattenList, unflattenList, type ListRow } from '#lib/editor/lists.js';
	import type { ListData } from '#lib/editor/forms.js';
	import { t } from '#lib/i18n/index.svelte.js';
	import FormatToolbar from './FormatToolbar.svelte';

	interface Props {
		/** Visible label of the group, e.g. "Punkte". */
		label: string;
		list: ListData;
		onchange: (list: ListData) => void;
		/** Offer the bullets/numbered switch. */
		styleSwitch?: boolean;
		toolbar?: boolean;
	}
	let { label, list, onchange, styleSwitch = false, toolbar = true }: Props = $props();

	const uid = $props.id();
	const rows = $derived(flattenList(list));
	let inputs: (HTMLInputElement | null)[] = $state([]);
	let last = $state<HTMLInputElement | null>(null);
	let dragFrom = $state<number | null>(null);
	let dropAt = $state<number | null>(null);

	const commit = (next: ListRow[]) => onchange(unflattenList(next, list));
	const setText = (i: number, text: string) => commit(rows.map((r, k) => (k === i ? { ...r, text } : r)));

	async function focusRow(i: number) {
		await tick();
		inputs[i]?.focus();
	}

	function add(at = rows.length, depth: 0 | 1 = 0) {
		const next = rows.slice();
		next.splice(at, 0, { text: '', depth });
		commit(next);
		void focusRow(at);
	}

	function remove(i: number) {
		commit(rows.filter((_, k) => k !== i));
		void focusRow(Math.max(0, i - 1));
	}

	function move(from: number, to: number) {
		if (to < 0 || to >= rows.length || from === to) return;
		const next = rows.slice();
		const [r] = next.splice(from, 1);
		next.splice(to, 0, r!);
		commit(next);
	}

	function toggleDepth(i: number) {
		const row = rows[i]!;
		if (row.depth === 0 && i === 0) return;
		commit(rows.map((r, k) => (k === i ? { ...r, depth: (r.depth === 0 ? 1 : 0) as 0 | 1 } : r)));
	}

	function onRowKey(e: KeyboardEvent, i: number) {
		if (e.key === 'Enter') {
			e.preventDefault();
			add(i + 1, rows[i]!.depth);
		} else if (e.key === 'Backspace' && rows[i]!.text === '' && rows.length > 1) {
			e.preventDefault();
			remove(i);
		}
	}

	async function onGripKey(e: KeyboardEvent, i: number) {
		if (e.key !== 'ArrowUp' && e.key !== 'ArrowDown') return;
		e.preventDefault();
		const to = e.key === 'ArrowUp' ? i - 1 : i + 1;
		if (to < 0 || to >= rows.length) return;
		move(i, to);
		await tick();
		document.getElementById(`${uid}-grip-${to}`)?.focus();
	}

	function onDragOver(e: DragEvent, i: number) {
		if (dragFrom === null) return;
		e.preventDefault();
		const rect = (e.currentTarget as HTMLElement).getBoundingClientRect();
		dropAt = e.clientY < rect.top + rect.height / 2 ? i : i + 1;
	}

	function onDrop(e: DragEvent) {
		e.preventDefault();
		if (dragFrom !== null && dropAt !== null) move(dragFrom, dropAt > dragFrom ? dropAt - 1 : dropAt);
		dragFrom = dropAt = null;
	}
</script>

<div class="list">
	<div class="head">
		<span class="title" id="{uid}-title">{label}</span>
		{#if toolbar}<FormatToolbar target={() => last} />{/if}
	</div>

	{#if styleSwitch}
		<div class="style" role="group" aria-label={t.editor.fields.listStyle}>
			<button type="button" aria-pressed={!list.ordered} onclick={() => onchange({ ...list, ordered: false })}>
				{t.editor.fields.bulleted}
			</button>
			<button type="button" aria-pressed={list.ordered} onclick={() => onchange({ ...list, ordered: true })}>
				{t.editor.fields.numbered}
			</button>
		</div>
	{/if}

	<ul role="list" aria-labelledby="{uid}-title" ondragover={(e) => e.preventDefault()} ondrop={onDrop}>
		{#each rows as row, i (i)}
			<li class:sub={row.depth === 1} class:before={dragFrom !== null && dropAt === i} class:after={dragFrom !== null && dropAt === i + 1 && i === rows.length - 1} ondragover={(e) => onDragOver(e, i)}>
				<button
					type="button"
					class="icon grip"
					id="{uid}-grip-{i}"
					draggable="true"
					aria-label={t.editor.fields.moveRow(i + 1)}
					title={t.editor.fields.moveRow(i + 1)}
					ondragstart={(e) => {
						dragFrom = i;
						e.dataTransfer?.setData('text/plain', String(i));
						if (e.dataTransfer) e.dataTransfer.effectAllowed = 'move';
					}}
					ondragend={() => (dragFrom = dropAt = null)}
					onkeydown={(e) => onGripKey(e, i)}
				>
					<Icon name="grip" size={18} />
				</button>
				<input
					bind:this={inputs[i]}
					value={row.text}
					aria-label={t.editor.fields.pointN(i + 1)}
					onfocus={(e) => (last = e.currentTarget)}
					oninput={(e) => setText(i, e.currentTarget.value)}
					onkeydown={(e) => onRowKey(e, i)}
				/>
				<button
					type="button"
					class="icon"
					disabled={row.depth === 0 && i === 0}
					aria-label={row.depth === 0 ? t.editor.fields.indent : t.editor.fields.outdent}
					title={row.depth === 0 ? t.editor.fields.indent : t.editor.fields.outdent}
					onclick={() => toggleDepth(i)}
				>
					<Icon name={row.depth === 0 ? 'arrow-right' : 'arrow-left'} size={16} />
				</button>
				<button type="button" class="icon" aria-label={t.editor.fields.removePoint(i + 1)} title={t.editor.fields.removePoint(i + 1)} onclick={() => remove(i)}>
					<Icon name="x" size={18} />
				</button>
			</li>
		{/each}
	</ul>

	<button type="button" class="add" onclick={() => add()}>
		{t.editor.fields.addPoint}
		<Icon name="plus" size={16} />
	</button>
</div>

<style>
	.list {
		display: flex;
		flex-direction: column;
		gap: var(--space-2);
	}
	.head {
		display: flex;
		align-items: center;
		justify-content: space-between;
		gap: var(--space-2);
	}
	.title {
		font: 700 14px/18px var(--font-sans);
	}
	.style {
		display: inline-flex;
		align-self: flex-start;
		padding: 2px;
		border: var(--border-width-thin) solid var(--color-border-default);
		border-radius: var(--radius-full);
		background: var(--color-bg-surface);
	}
	.style button {
		padding: 4px 12px;
		border: 0;
		border-radius: var(--radius-full);
		background: none;
		color: var(--color-text-muted);
		font: 700 13px/18px var(--font-sans);
		cursor: pointer;
	}
	.style button[aria-pressed='true'] {
		background: var(--color-bg-selected);
		color: var(--color-text-info);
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
		gap: 2px;
		border-radius: var(--radius-md);
	}
	li.sub {
		margin-left: 28px;
	}
	li.before {
		box-shadow: 0 -3px 0 var(--color-border-selected);
	}
	li.after {
		box-shadow: 0 3px 0 var(--color-border-selected);
	}
	input {
		flex: 1;
		min-width: 0;
		height: 44px;
		padding: 0 var(--space-4);
		border: var(--border-width-default) solid var(--color-border-strong);
		border-radius: var(--radius-md);
		background: var(--color-bg-surface);
		font-size: 16px;
	}
	input:focus {
		outline: none;
		border-color: var(--color-border-selected);
	}
	.icon {
		display: grid;
		place-items: center;
		width: 32px;
		height: 36px;
		padding: 0;
		border: 0;
		border-radius: var(--radius-sm);
		background: none;
		color: var(--color-text-muted);
		cursor: pointer;
	}
	.icon:hover:not(:disabled) {
		background: var(--color-bg-subtle);
		color: var(--color-text-primary);
	}
	.icon:disabled {
		opacity: 0.3;
		cursor: default;
	}
	.grip {
		cursor: grab;
	}
	.add {
		display: inline-flex;
		align-items: center;
		gap: 6px;
		align-self: flex-start;
		padding: 8px 10px;
		border: 0;
		border-radius: var(--radius-sm);
		background: none;
		color: var(--color-text-action);
		font: 700 15px/20px var(--font-sans);
		cursor: pointer;
	}
	.add:hover {
		background: var(--color-bg-selected);
	}
</style>
