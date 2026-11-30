<script lang="ts">
	import Icon from '../Icon.svelte';
	import {
		EXERCISE_TYPES,
		promptOf,
		summarise,
		switchType,
		typeOf,
		type ExerciseType,
		type ExerciseValue,
		type Issue
	} from '#lib/editor/exercises.js';
	import { t } from '#lib/i18n/index.svelte.js';
	import TextField from '../TextField.svelte';
	import ExerciseFields from './ExerciseFields.svelte';

	interface Props {
		n: number;
		count: number;
		value: ExerciseValue;
		issues: Issue[];
		open: boolean;
		/** The slide's only exercise: no number, no collapsing, no moving or deleting. */
		single?: boolean;
		ontoggle: () => void;
		onchange: (value: ExerciseValue) => void;
		onmove: (delta: -1 | 1) => void;
		onremove: () => void;
	}
	let { n, count, value, issues, open, single = false, ontoggle, onchange, onmove, onremove }: Props = $props();

	const uid = $props.id();
	const e = $derived(t.editor.exercise);
	const type = $derived(typeOf(value));
	const validity = $derived(summarise(issues));
	const title = $derived(typeof value.title === 'string' ? value.title : '');
	const snippet = $derived(promptOf(value).replace(/\s+/g, ' ').slice(0, 80));
	const typeName = $derived(type ? e.types[type] : '?');

	let more = $state(false);
	const shortTitleBad = $derived(issues.some((i) => i.code === 'titleMissing'));
</script>

<section class="card" class:open={open || single} aria-labelledby={single ? undefined : `${uid}-h`} aria-label={single ? e.cardLabel : undefined}>
	{#if !single}
	<header>
		<button
			type="button"
			class="toggle"
			id="{uid}-h"
			aria-expanded={open}
			aria-controls="{uid}-body"
			aria-label={open ? e.collapse(n) : e.expand(n)}
			onclick={ontoggle}
		>
			<Icon name={open ? 'chevron-up' : 'chevron-down'} size={18} />
			<span class="num">{e.cardN(n)}</span>
			<span class="kind">{typeName}</span>
			{#if !open}
				<span class="snippet">{title || e.untitled}{snippet ? ` · ${snippet}` : ''}</span>
			{/if}
		</button>
		{#if validity.state !== 'valid'}
			<span class="flag" class:err={validity.state === 'errors'} title={issues.map((i) => e.issues[i.code](i.n ?? 0)).join('\n')}>
				{validity.state === 'errors' ? e.errors : e.hints(validity.n)}
			</span>
		{/if}
		<button type="button" class="icon" disabled={n <= 1} aria-label={e.moveUp(n)} title={e.moveUp(n)} onclick={() => onmove(-1)}>
			<Icon name="chevron-up" size={18} />
		</button>
		<button type="button" class="icon" disabled={n >= count} aria-label={e.moveDown(n)} title={e.moveDown(n)} onclick={() => onmove(1)}>
			<Icon name="chevron-down" size={18} />
		</button>
		<button type="button" class="icon" aria-label={e.remove(n)} title={e.remove(n)} onclick={onremove}>
			<Icon name="x" size={18} />
		</button>
	</header>
	{/if}

	{#if open || single}
		<div class="body" id="{uid}-body">
			<div class="types" role="group" aria-label={e.typeLabel}>
				{#each EXERCISE_TYPES as k (k)}
					<button type="button" class="chip" aria-pressed={type === k} onclick={() => onchange(switchType(value, k as ExerciseType))}>{e.types[k]}</button>
				{/each}
			</div>

			<ExerciseFields {value} {onchange} />

			<div class="more">
				<button type="button" class="moreBtn" aria-expanded={more || shortTitleBad} aria-controls="{uid}-more" onclick={() => (more = !more)}>
					<Icon name={more || shortTitleBad ? 'chevron-up' : 'chevron-down'} size={16} />
					{e.more}
				</button>
				{#if more || shortTitleBad}
					<div id="{uid}-more">
						<TextField label={e.shortTitle} hint={e.shortTitleHint} bind:value={() => title, (v) => onchange({ ...value, title: v })} />
					</div>
				{/if}
			</div>

			{#if issues.length > 0}
				<ul class="issues" class:warnOnly={validity.state === 'hints'} aria-label={e.status}>
					{#each issues as i, k (k)}
						<li class:warn={i.severity === 'warning'}>{e.issues[i.code](i.n ?? 0)}</li>
					{/each}
				</ul>
			{/if}
		</div>
	{/if}
</section>

<style>
	.card {
		border: var(--border-width-thin) solid var(--color-border-default);
		border-radius: var(--radius-lg);
		background: var(--color-bg-surface);
	}
	.card.open {
		border-color: var(--color-border-strong);
	}
	header {
		display: flex;
		align-items: center;
		gap: 2px;
		padding: 4px 6px 4px 4px;
	}
	.toggle {
		display: flex;
		flex: 1;
		align-items: center;
		gap: var(--space-2);
		min-width: 0;
		padding: 8px;
		border: 0;
		border-radius: var(--radius-md);
		background: none;
		color: var(--color-text-primary);
		font: 400 15px/20px var(--font-sans);
		text-align: left;
		cursor: pointer;
	}
	.toggle:hover {
		background: var(--color-bg-subtle);
	}
	.num {
		font-weight: 700;
	}
	.kind {
		padding: 2px 8px;
		border-radius: var(--radius-full);
		background: var(--color-bg-selected);
		color: var(--color-text-info);
		font: 700 12px/16px var(--font-sans);
		white-space: nowrap;
	}
	.snippet {
		overflow: hidden;
		color: var(--color-text-muted);
		text-overflow: ellipsis;
		white-space: nowrap;
	}
	.flag {
		padding: 2px 8px;
		border-radius: var(--radius-full);
		background: var(--color-bg-partial);
		color: var(--color-text-partial);
		font: 700 12px/16px var(--font-sans);
		white-space: nowrap;
	}
	.flag.err {
		background: var(--color-bg-incorrect);
		color: var(--color-text-incorrect);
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
	.body {
		display: flex;
		flex-direction: column;
		gap: var(--space-4);
		padding: var(--space-2) var(--space-5) var(--space-5);
	}
	.types {
		display: flex;
		flex-wrap: wrap;
		gap: var(--space-2);
	}
	.chip {
		padding: 6px 14px;
		border: var(--border-width-default) solid var(--color-border-strong);
		border-radius: var(--radius-full);
		background: var(--color-bg-surface);
		color: var(--color-text-secondary);
		font: 700 14px/20px var(--font-sans);
		cursor: pointer;
	}
	.chip[aria-pressed='true'] {
		border-color: var(--color-border-selected);
		background: var(--color-bg-selected);
		color: var(--color-text-info);
	}
	.more {
		display: flex;
		flex-direction: column;
		gap: var(--space-2);
	}
	.moreBtn {
		display: inline-flex;
		align-items: center;
		align-self: flex-start;
		gap: 6px;
		padding: 6px 8px;
		border: 0;
		border-radius: var(--radius-sm);
		background: none;
		color: var(--color-text-secondary);
		font: 700 14px/20px var(--font-sans);
		cursor: pointer;
	}
	.moreBtn:hover {
		background: var(--color-bg-subtle);
	}
	.issues {
		display: flex;
		flex-direction: column;
		gap: 4px;
		margin: 0;
		padding: var(--space-3) var(--space-4);
		border-radius: var(--radius-md);
		background: var(--color-bg-incorrect);
		color: var(--color-text-incorrect);
		font: 400 14px/20px var(--font-sans);
		list-style: none;
	}
	.issues.warnOnly {
		background: var(--color-bg-partial);
		color: var(--color-text-partial);
	}
</style>
