<script lang="ts">
	import { tick } from 'svelte';
	import Icon from '../Icon.svelte';
	import { LONG_LINE, MAX_INDENT, pasteToLines, type CodeLine } from '#lib/editor/exercises.js';
	import { t } from '#lib/i18n/index.svelte.js';

	interface Props {
		label: string;
		lines: CodeLine[];
		onchange: (lines: CodeLine[]) => void;
		max: number;
		hint?: string;
		lineLabel: (n: number) => string;
		removeLabel: (n: number) => string;
		addLabel: string;
		/** Offer "paste code, one line each". */
		paste?: boolean;
	}
	let { label, lines, onchange, max, hint, lineLabel, removeLabel, addLabel, paste = false }: Props = $props();

	const uid = $props.id();
	const e = $derived(t.editor.exercise);
	let inputs: (HTMLInputElement | null)[] = $state([]);
	let dragFrom = $state<number | null>(null);
	let dropAt = $state<number | null>(null);
	let pasteOpen = $state(false);
	let pasteText = $state('');

	const setLine = (i: number, patch: Partial<CodeLine>) => onchange(lines.map((l, k) => (k === i ? { ...l, ...patch } : l)));

	async function add() {
		onchange([...lines, { code: '', indent: lines.at(-1)?.indent ?? 0 }]);
		await tick();
		inputs[lines.length]?.focus();
	}

	function remove(i: number) {
		onchange(lines.filter((_, k) => k !== i));
	}

	function move(from: number, to: number) {
		if (to < 0 || to >= lines.length || from === to) return;
		const next = lines.slice();
		const [l] = next.splice(from, 1);
		next.splice(to, 0, l!);
		onchange(next);
	}

	async function onGripKey(ev: KeyboardEvent, i: number) {
		if (ev.key !== 'ArrowUp' && ev.key !== 'ArrowDown') return;
		ev.preventDefault();
		const to = ev.key === 'ArrowUp' ? i - 1 : i + 1;
		if (to < 0 || to >= lines.length) return;
		move(i, to);
		await tick();
		document.getElementById(`${uid}-grip-${to}`)?.focus();
	}

	function onDragOver(ev: DragEvent, i: number) {
		if (dragFrom === null) return;
		ev.preventDefault();
		const rect = (ev.currentTarget as HTMLElement).getBoundingClientRect();
		dropAt = ev.clientY < rect.top + rect.height / 2 ? i : i + 1;
	}

	function onDrop(ev: DragEvent) {
		ev.preventDefault();
		if (dragFrom !== null && dropAt !== null) move(dragFrom, dropAt > dragFrom ? dropAt - 1 : dropAt);
		dragFrom = dropAt = null;
	}

	function applyPaste() {
		const parsed = pasteToLines(pasteText);
		if (parsed.length === 0) return;
		const keep = lines.filter((l) => l.code.trim() !== '');
		onchange([...keep, ...parsed]);
		pasteText = '';
		pasteOpen = false;
	}
</script>

<div class="lines">
	<span class="title" id="{uid}-t">{label}</span>
	{#if hint}<p class="hint">{hint}</p>{/if}
	<ul role="list" aria-labelledby="{uid}-t" ondragover={(ev) => ev.preventDefault()} ondrop={onDrop}>
		{#each lines as line, i (i)}
			<li class:before={dragFrom !== null && dropAt === i} class:after={dragFrom !== null && dropAt === i + 1 && i === lines.length - 1} ondragover={(ev) => onDragOver(ev, i)}>
				<button
					type="button"
					class="icon grip"
					id="{uid}-grip-{i}"
					draggable="true"
					aria-label={e.moveLine(i + 1)}
					title={e.moveLine(i + 1)}
					ondragstart={(ev) => {
						dragFrom = i;
						ev.dataTransfer?.setData('text/plain', String(i));
						if (ev.dataTransfer) ev.dataTransfer.effectAllowed = 'move';
					}}
					ondragend={() => (dragFrom = dropAt = null)}
					onkeydown={(ev) => onGripKey(ev, i)}
				>
					<Icon name="grip" size={18} />
				</button>
				<div class="field" style:padding-left="{line.indent * 14}px">
					<input
						bind:this={inputs[i]}
						class="code"
						value={line.code}
						spellcheck="false"
						autocapitalize="off"
						aria-label={lineLabel(i + 1)}
						aria-invalid={line.code !== line.code.trimStart() || undefined}
						oninput={(ev) => setLine(i, { code: ev.currentTarget.value })}
					/>
				</div>
				<button type="button" class="icon" disabled={line.indent <= 0} aria-label={e.indentLess(i + 1)} title={e.indentLess(i + 1)} onclick={() => setLine(i, { indent: line.indent - 1 })}>
					<Icon name="arrow-left" size={16} />
				</button>
				<span class="level" title={e.indentLevel(line.indent)}>{line.indent}</span>
				<button type="button" class="icon" disabled={line.indent >= MAX_INDENT} aria-label={e.indentMore(i + 1)} title={e.indentMore(i + 1)} onclick={() => setLine(i, { indent: line.indent + 1 })}>
					<Icon name="arrow-right" size={16} />
				</button>
				<button type="button" class="icon" aria-label={removeLabel(i + 1)} title={removeLabel(i + 1)} onclick={() => remove(i)}>
					<Icon name="x" size={18} />
				</button>
				{#if line.code.trim().length > LONG_LINE}<p class="long" role="note">{e.longLine}</p>{/if}
			</li>
		{/each}
	</ul>

	<div class="actions">
		<button type="button" class="add" disabled={lines.length >= max} onclick={add}>
			{addLabel}
			<Icon name="plus" size={16} />
		</button>
		{#if paste}
			<button type="button" class="add" aria-expanded={pasteOpen} aria-controls="{uid}-paste" onclick={() => (pasteOpen = !pasteOpen)}>{e.paste}</button>
		{/if}
	</div>

	{#if paste && pasteOpen}
		<div class="paste" id="{uid}-paste">
			<label for="{uid}-paste-text">{e.pasteLabel}</label>
			<textarea id="{uid}-paste-text" rows="6" spellcheck="false" bind:value={pasteText} aria-describedby="{uid}-paste-hint"></textarea>
			<p class="hint" id="{uid}-paste-hint">{e.pasteHint}</p>
			<button type="button" class="apply" disabled={pasteText.trim() === ''} onclick={applyPaste}>{e.pasteApply}</button>
		</div>
	{/if}
</div>

<style>
	.lines {
		display: flex;
		flex-direction: column;
		gap: var(--space-2);
	}
	.title {
		font: 700 14px/18px var(--font-sans);
	}
	.hint {
		margin: 0;
		color: var(--color-text-muted);
		font: 400 13px/18px var(--font-sans);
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
		flex-wrap: wrap;
		align-items: center;
		gap: 2px;
		border-radius: var(--radius-md);
	}
	li.before {
		box-shadow: 0 -3px 0 var(--color-border-selected);
	}
	li.after {
		box-shadow: 0 3px 0 var(--color-border-selected);
	}
	.field {
		display: flex;
		flex: 1;
		min-width: 120px;
	}
	.code {
		flex: 1;
		min-width: 0;
		height: 44px;
		padding: 0 var(--space-3);
		border: var(--border-width-default) solid var(--color-border-strong);
		border-radius: var(--radius-md);
		background: var(--color-bg-surface);
		font: 400 15px/20px var(--font-mono);
	}
	.code:focus {
		outline: none;
		border-color: var(--color-border-selected);
	}
	.code[aria-invalid='true'] {
		border-color: var(--color-border-incorrect);
	}
	.level {
		min-width: 14px;
		color: var(--color-text-secondary);
		font: 700 13px/18px var(--font-mono);
		text-align: center;
	}
	.long {
		flex-basis: 100%;
		margin: 0 0 0 36px;
		color: var(--color-text-partial);
		font: 400 13px/18px var(--font-sans);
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
	.actions {
		display: flex;
		flex-wrap: wrap;
		gap: var(--space-2);
	}
	.add {
		display: inline-flex;
		align-items: center;
		gap: 6px;
		padding: 8px 10px;
		border: 0;
		border-radius: var(--radius-sm);
		background: none;
		color: var(--color-text-action);
		font: 700 15px/20px var(--font-sans);
		cursor: pointer;
	}
	.add:hover:not(:disabled) {
		background: var(--color-bg-selected);
	}
	.add:disabled {
		color: var(--color-text-subtle);
		cursor: default;
	}
	.paste {
		display: flex;
		flex-direction: column;
		gap: 6px;
		padding: var(--space-4);
		border: var(--border-width-thin) solid var(--color-border-default);
		border-radius: var(--radius-md);
		background: var(--color-bg-subtle);
	}
	.paste label {
		font: 700 14px/18px var(--font-sans);
	}
	textarea {
		padding: 10px var(--space-3);
		border: var(--border-width-default) solid var(--color-border-strong);
		border-radius: var(--radius-md);
		background: var(--color-bg-surface);
		font: 400 14px/20px var(--font-mono);
		resize: vertical;
		white-space: pre;
	}
	textarea:focus {
		outline: none;
		border-color: var(--color-border-selected);
	}
	.apply {
		align-self: flex-start;
		padding: 8px 14px;
		border: 0;
		border-radius: var(--radius-md);
		background: var(--color-bg-primary);
		color: var(--color-text-inverse);
		font: 700 15px/20px var(--font-sans);
		cursor: pointer;
	}
	.apply:disabled {
		opacity: 0.4;
		cursor: default;
	}
</style>
