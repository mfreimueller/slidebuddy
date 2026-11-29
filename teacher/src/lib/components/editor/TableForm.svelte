<script lang="ts">
	import { tick } from 'svelte';
	import type { Align, TableData, TableForm } from '#lib/editor/forms.js';
	import { t } from '#lib/i18n/index.svelte.js';
	import Icon from '../Icon.svelte';
	import TextField from '../TextField.svelte';
	import ExtraTexts from './ExtraTexts.svelte';
	import FormatToolbar from './FormatToolbar.svelte';
	import HighlightBox from './HighlightBox.svelte';
	import NotesField from './NotesField.svelte';

	interface Props {
		form: TableForm;
		onchange: (form: TableForm) => void;
	}
	let { form, onchange }: Props = $props();

	const uid = $props.id();
	const table = $derived(form.table);
	let last = $state<HTMLTextAreaElement | null>(null);

	/** Grows a cell's height with its text (cells look like one line until the text needs more). */
	function autosize(el: HTMLTextAreaElement, _text: string) {
		const fit = () => {
			el.style.height = 'auto';
			el.style.height = `${el.scrollHeight + (el.offsetHeight - el.clientHeight)}px`;
		};
		fit();
		const ro = new ResizeObserver(fit);
		ro.observe(el);
		return { update: fit, destroy: () => ro.disconnect() };
	}
	/** Cells are single-line in Markdown. */
	const oneLine = (text: string) => text.replace(/\s*\r?\n\s*/g, ' ');

	const commit = (next: TableData) => onchange({ ...form, table: next });
	/** Row -1 is the header. */
	const cellId = (r: number, c: number) => `${uid}-c-${r}-${c}`;

	async function focusCell(r: number, c: number) {
		await tick();
		document.getElementById(cellId(r, c))?.focus();
	}

	function setHeader(c: number, text: string) {
		commit({ ...table, header: table.header.map((h, k) => (k === c ? text : h)) });
	}
	function setCell(r: number, c: number, text: string) {
		commit({ ...table, rows: table.rows.map((row, i) => (i === r ? row.map((x, k) => (k === c ? text : x)) : row)) });
	}
	function setAlign(c: number, a: Align) {
		commit({ ...table, align: table.align.map((x, k) => (k === c ? a : x)) });
	}

	function addRow(at = table.rows.length, col = 0) {
		const rows = table.rows.slice();
		rows.splice(at, 0, table.header.map(() => ''));
		commit({ ...table, rows });
		void focusCell(at, col);
	}
	function removeRow(r: number) {
		commit({ ...table, rows: table.rows.filter((_, i) => i !== r) });
		void focusCell(Math.min(r, table.rows.length - 2), 0);
	}
	function moveRow(r: number, to: number) {
		if (to < 0 || to >= table.rows.length) return;
		const rows = table.rows.slice();
		const [row] = rows.splice(r, 1);
		rows.splice(to, 0, row!);
		commit({ ...table, rows });
		void focusCell(to, 0);
	}
	function addColumn() {
		commit({
			...table,
			header: [...table.header, ''],
			align: [...table.align, ''],
			rows: table.rows.map((row) => [...row, ''])
		});
		void focusCell(-1, table.header.length);
	}
	function removeColumn(c: number) {
		if (table.header.length <= 1) return;
		const drop = <T,>(xs: T[]) => xs.filter((_, k) => k !== c);
		commit({ ...table, header: drop(table.header), align: drop(table.align), rows: table.rows.map(drop) });
	}

	function onKey(e: KeyboardEvent, r: number, c: number) {
		if (e.altKey && (e.key === 'ArrowUp' || e.key === 'ArrowDown') && r >= 0) {
			e.preventDefault();
			moveRow(r, r + (e.key === 'ArrowUp' ? -1 : 1));
			void focusCell(r + (e.key === 'ArrowUp' ? -1 : 1), c);
		} else if (e.key === 'Enter') {
			e.preventDefault();
			if (r + 1 < table.rows.length) void focusCell(r + 1, c);
			else addRow(table.rows.length, c);
		}
	}
</script>

<TextField label={t.editor.fields.heading} bind:value={() => form.heading, (heading) => onchange({ ...form, heading })} />

<div class="grid">
	<div class="head">
		<span class="title">{t.editor.fields.table}</span>
		<FormatToolbar target={() => last} />
	</div>
	<p class="hint">{t.editor.fields.tableHint}</p>
	<div class="scroll">
		<table style:min-width="{table.header.length * 120 + 112}px">
			<thead>
				<tr>
					{#each table.header as h, c (c)}
						<th scope="col">
							<div class="colbar">
								<select
									aria-label={t.editor.fields.align(c + 1)}
									value={table.align[c]}
									onchange={(e) => setAlign(c, e.currentTarget.value as Align)}
								>
									<option value="">{t.editor.fields.alignDefault}</option>
									<option value="left">{t.editor.fields.alignLeft}</option>
									<option value="center">{t.editor.fields.alignCenter}</option>
									<option value="right">{t.editor.fields.alignRight}</option>
								</select>
								<button
									type="button"
									class="icon"
									disabled={table.header.length <= 1}
									aria-label={t.editor.fields.removeColumn(c + 1)}
									title={t.editor.fields.removeColumn(c + 1)}
									onclick={() => removeColumn(c)}
								>
									<Icon name="x" size={16} />
								</button>
							</div>
							<textarea
								rows="1"
								use:autosize={h}
								id={cellId(-1, c)}
								class="head-cell"
								style:text-align={table.align[c] || undefined}
								value={h}
								placeholder={t.editor.fields.columnN(c + 1)}
								aria-label={t.editor.fields.headerCell(c + 1)}
								onfocus={(e) => (last = e.currentTarget)}
								oninput={(e) => setHeader(c, oneLine(e.currentTarget.value))}
								onkeydown={(e) => onKey(e, -1, c)}
							></textarea>
						</th>
					{/each}
					<th class="actions"></th>
				</tr>
			</thead>
			<tbody>
				{#each table.rows as row, r (r)}
					<tr>
						{#each row as cell, c (c)}
							<td>
								<textarea
									rows="1"
									use:autosize={cell}
									id={cellId(r, c)}
									style:text-align={table.align[c] || undefined}
									value={cell}
									aria-label={t.editor.fields.cell(r + 1, c + 1)}
									onfocus={(e) => (last = e.currentTarget)}
									oninput={(e) => setCell(r, c, oneLine(e.currentTarget.value))}
									onkeydown={(e) => onKey(e, r, c)}
								></textarea>
							</td>
						{/each}
						<td class="actions">
							<button type="button" class="icon" disabled={r === 0} aria-label={t.editor.fields.moveRowUp(r + 1)} title="{t.editor.fields.moveRowUp(r + 1)} (Alt+↑)" onclick={() => moveRow(r, r - 1)}>
								<Icon name="chevron-up" size={16} />
							</button>
							<button type="button" class="icon" disabled={r === table.rows.length - 1} aria-label={t.editor.fields.moveRowDown(r + 1)} title="{t.editor.fields.moveRowDown(r + 1)} (Alt+↓)" onclick={() => moveRow(r, r + 1)}>
								<Icon name="chevron-down" size={16} />
							</button>
							<button type="button" class="icon" aria-label={t.editor.fields.removeRow(r + 1)} title={t.editor.fields.removeRow(r + 1)} onclick={() => removeRow(r)}>
								<Icon name="x" size={16} />
							</button>
						</td>
					</tr>
				{/each}
			</tbody>
		</table>
	</div>
	<div class="adds">
		<button type="button" class="add" onclick={() => addRow()}>
			{t.editor.fields.addRow}
			<Icon name="plus" size={16} />
		</button>
		<button type="button" class="add" onclick={addColumn}>
			{t.editor.fields.addColumn}
			<Icon name="plus" size={16} />
		</button>
	</div>
</div>

<HighlightBox box={form.box} position={form.boxPosition} onchange={(box, boxPosition) => onchange({ ...form, box, boxPosition })} />
<ExtraTexts intro={form.intro} outro={form.outro} onchange={(patch) => onchange({ ...form, ...patch })} />
<NotesField notes={form.notes} onchange={(notes) => onchange({ ...form, notes })} />

<style>
	.grid {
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
	.hint {
		margin: 0;
		color: var(--color-text-muted);
		font: 400 13px/18px var(--font-sans);
	}
	.scroll {
		overflow-x: auto;
		padding-bottom: var(--space-2);
	}
	table {
		width: 100%;
		table-layout: fixed;
		border-collapse: separate;
		border-spacing: 0 var(--space-2);
	}
	th,
	td {
		padding: 0 var(--space-1);
		vertical-align: top;
		font-weight: normal;
	}
	th.actions,
	td.actions {
		width: 112px;
		white-space: nowrap;
		vertical-align: middle;
	}
	.colbar {
		display: flex;
		align-items: center;
		gap: 2px;
		margin-bottom: 4px;
	}
	select {
		flex: 1;
		min-width: 0;
		height: 32px;
		padding: 0 var(--space-2);
		border: var(--border-width-thin) solid var(--color-border-default);
		border-radius: var(--radius-sm);
		background: var(--color-bg-surface);
		font: 600 13px/18px var(--font-sans);
	}
	textarea {
		display: block;
		box-sizing: border-box;
		width: 100%;
		min-height: 44px;
		padding: 10px var(--space-3);
		resize: none;
		overflow: hidden;
		font-family: inherit;
		line-height: 20px;
		border: var(--border-width-default) solid var(--color-border-strong);
		border-radius: var(--radius-md);
		background: var(--color-bg-surface);
		font-size: 16px;
	}
	textarea.head-cell {
		background: var(--color-bg-subtle);
		font-weight: 700;
	}
	textarea:focus {
		outline: none;
		border-color: var(--color-border-selected);
	}
	.icon {
		display: inline-grid;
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
	.adds {
		display: flex;
		gap: var(--space-3);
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
	.add:hover {
		background: var(--color-bg-selected);
	}
</style>
