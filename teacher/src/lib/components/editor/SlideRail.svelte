<script lang="ts">
	import { tick } from 'svelte';
	import { slideTitle } from '#lib/editor/offsets.js';
	import type { EditorSession } from '#lib/editor/session.svelte.js';
	import { t } from '#lib/i18n/index.svelte.js';
	import Icon from '../Icon.svelte';
	import Menu, { type MenuItem } from '../Menu.svelte';

	interface Props {
		session: EditorSession;
		/** Open the "new slide" dialog for inserting at this position. */
		onadd: (at: number) => void;
		/** Enter on a slide: move the focus into the editing area. */
		onenter: () => void;
	}
	let { session, onadd, onenter }: Props = $props();

	const uid = $props.id();
	let buttons: (HTMLButtonElement | null)[] = $state([]);
	let dragFrom = $state<number | null>(null);
	let dropAt = $state<number | null>(null);
	let menu = $state<{ index: number; pos: { x: number; y: number } } | null>(null);

	const typeLabel = (i: number) => {
		const a = session.analyses[i]!.form;
		return a.type === 'exercise' ? t.editor.exerciseN(a.exercises.length) : t.editor.types[a.type];
	};

	async function go(i: number) {
		const to = Math.max(0, Math.min(i, session.slideCountNow - 1));
		session.selectSlide(to, { scroll: session.mode === 'markdown' });
		await tick();
		buttons[to]?.focus();
	}

	async function onkey(e: KeyboardEvent, i: number) {
		if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
			e.preventDefault();
			const to = i + (e.key === 'ArrowDown' ? 1 : -1);
			if (e.altKey) {
				if (to < 0 || to >= session.slideCountNow) return;
				session.move(i, to);
				await tick();
				buttons[to]?.focus();
			} else await go(to);
		} else if (e.key === 'Home') {
			e.preventDefault();
			await go(0);
		} else if (e.key === 'End') {
			e.preventDefault();
			await go(session.slideCountNow - 1);
		} else if (e.key === 'Enter') {
			e.preventDefault();
			onenter();
		} else if (e.key === 'ContextMenu' || (e.key === 'F10' && e.shiftKey)) {
			e.preventDefault();
			openMenuFor(i);
		}
	}

	function openMenuFor(i: number) {
		if (session.readOnly) return;
		const r = buttons[i]?.getBoundingClientRect();
		session.selectSlide(i, { scroll: session.mode === 'markdown' });
		menu = { index: i, pos: { x: (r?.right ?? 0) - 8, y: (r?.top ?? 0) + 8 } };
	}

	// Menu closes (menu = null) before an item's onselect runs, so the index is captured here, not read lazily.
	const items = $derived.by<MenuItem[]>(() => {
		if (!menu) return [];
		const i = menu.index;
		return [
			{ label: t.editor.rail.duplicate, onselect: () => session.duplicate(i) },
			{ label: t.editor.rail.insertBefore, onselect: () => onadd(i) },
			{ label: t.editor.rail.insertAfter, onselect: () => onadd(i + 1) },
			{ label: t.editor.rail.delete, danger: true, disabled: session.slideCountNow <= 1, onselect: () => session.remove(i) }
		];
	});

	function onDragOver(e: DragEvent, i: number) {
		if (dragFrom === null) return;
		e.preventDefault();
		const rect = (e.currentTarget as HTMLElement).getBoundingClientRect();
		dropAt = e.clientY < rect.top + rect.height / 2 ? i : i + 1;
	}

	function onDrop(e: DragEvent) {
		e.preventDefault();
		if (dragFrom !== null && dropAt !== null) session.move(dragFrom, dropAt > dragFrom ? dropAt - 1 : dropAt);
		dragFrom = dropAt = null;
	}
</script>

<nav class="rail" aria-labelledby="{uid}-h">
	<h2 class="t-eyebrow" id="{uid}-h">{t.editor.rail.heading}</h2>
	<ul aria-label={t.editor.rail.aria} ondragover={(e) => e.preventDefault()} ondrop={onDrop}>
		{#each session.slideMds as md, i (i)}
			{@const selected = i === session.selected}
			{@const title = slideTitle(md)}
			<li
				class:dragging={dragFrom === i}
				class:before={dragFrom !== null && dropAt === i}
				class:after={dragFrom !== null && dropAt === i + 1 && i === session.slideCountNow - 1}
				draggable={!session.readOnly}
				ondragstart={(e) => {
					dragFrom = i;
					e.dataTransfer?.setData('text/plain', String(i));
					if (e.dataTransfer) e.dataTransfer.effectAllowed = 'move';
				}}
				ondragend={() => (dragFrom = dropAt = null)}
				ondragover={(e) => onDragOver(e, i)}
				oncontextmenu={(e) => {
					if (session.readOnly) return;
					e.preventDefault();
					session.selectSlide(i, { scroll: session.mode === 'markdown' });
					menu = { index: i, pos: { x: e.clientX, y: e.clientY } };
				}}
			>
				<button
					type="button"
					class="item"
					class:selected
					bind:this={buttons[i]}
					tabindex={selected ? 0 : -1}
					aria-current={selected ? 'true' : undefined}
					aria-label={t.editor.rail.item(i + 1, typeLabel(i), title)}
					title={t.editor.rail.hint}
					onclick={() => session.selectSlide(i, { scroll: session.mode === 'markdown' })}
					onkeydown={(e) => onkey(e, i)}
				>
					<span class="n" aria-hidden="true">{i + 1}</span>
					<span class="thumb" class:exercise={session.types[i] === 'exercise'} class:error={session.errorSlides.has(i + 1)} aria-hidden="true">{title}</span>
					<span class="type" aria-hidden="true">{typeLabel(i)}</span>
				</button>
				{#if session.errorSlides.has(i + 1)}
					<span class="err" role="img" aria-label={t.editor.rail.hasError} title={t.editor.rail.hasError}>!</span>
				{/if}
				{#if selected && !session.readOnly}
					<button type="button" class="more" aria-label={t.editor.rail.menu} aria-haspopup="menu" onclick={() => openMenuFor(i)}>
						<Icon name="more" size={16} />
					</button>
				{/if}
			</li>
		{/each}
	</ul>
	<button type="button" class="add" aria-label={t.editor.rail.addAria} onclick={() => onadd(session.selected + 1)}>
		{t.editor.rail.add}
		<Icon name="plus" size={16} />
	</button>
</nav>

<Menu open={menu !== null} {items} label={t.editor.rail.menu} pos={menu?.pos ?? { x: 0, y: 0 }} onclose={() => (menu = null)} />

<style>
	.rail {
		display: flex;
		flex-direction: column;
		gap: var(--space-3);
		min-height: 0;
		padding: var(--space-4) var(--space-3);
		overflow-y: auto;
		background: var(--color-bg-surface);
		border-right: var(--border-width-thin) solid var(--color-border-default);
	}
	h2 {
		padding: 0 var(--space-2);
		color: var(--color-text-muted);
	}
	ul {
		display: flex;
		flex-direction: column;
		gap: 4px;
		margin: 0;
		padding: 0;
		list-style: none;
	}
	li {
		position: relative;
		border-radius: var(--radius-md);
	}
	li.dragging {
		opacity: 0.4;
	}
	li.before {
		box-shadow: 0 -3px 0 var(--color-border-selected);
	}
	li.after {
		box-shadow: 0 3px 0 var(--color-border-selected);
	}
	.item {
		display: grid;
		grid-template-columns: 18px 56px minmax(0, 1fr);
		align-items: center;
		gap: var(--space-2);
		width: 100%;
		padding: 6px 6px 6px var(--space-2);
		border: var(--border-width-default) solid transparent;
		border-radius: var(--radius-md);
		background: none;
		color: var(--color-text-secondary);
		text-align: left;
		cursor: pointer;
	}
	.item:hover {
		background: var(--color-bg-subtle);
	}
	.item.selected {
		border-color: var(--color-border-selected);
		background: var(--color-bg-surface);
	}
	.n {
		color: var(--color-text-muted);
		font: 600 13px/16px var(--font-sans);
		text-align: right;
	}
	.thumb {
		display: block;
		height: 32px;
		padding: 3px 4px;
		overflow: hidden;
		border-radius: 4px;
		background: var(--color-bg-subtle);
		color: var(--color-text-muted);
		font: 600 8px/10px var(--font-sans);
	}
	.thumb.exercise {
		background: var(--color-bg-selected);
	}
	.thumb.error {
		background: var(--color-bg-incorrect);
	}
	.type {
		overflow: hidden;
		font: 600 14px/18px var(--font-sans);
		text-overflow: ellipsis;
		white-space: nowrap;
	}
	.err {
		position: absolute;
		top: 4px;
		left: 2px;
		display: grid;
		place-items: center;
		width: 16px;
		height: 16px;
		border-radius: 50%;
		background: var(--color-bg-incorrect-strong);
		color: var(--color-text-inverse);
		font: 800 11px/1 var(--font-sans);
	}
	.more {
		position: absolute;
		top: 50%;
		right: 2px;
		display: grid;
		place-items: center;
		width: 26px;
		height: 26px;
		padding: 0;
		transform: translateY(-50%);
		border: 0;
		border-radius: var(--radius-sm);
		background: var(--color-bg-surface);
		color: var(--color-text-muted);
		cursor: pointer;
	}
	.more:hover {
		background: var(--color-bg-subtle);
	}
	.item.selected .type {
		padding-right: 22px;
	}
	.add {
		display: inline-flex;
		align-items: center;
		gap: 6px;
		align-self: flex-start;
		padding: 8px var(--space-3);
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
