<script lang="ts">
	import { goto } from '$app/navigation';
	import { onMount } from 'svelte';
	import { api, ApiError } from '#lib/api.js';
	import { move, parseUnlocked } from '#lib/courses.js';
	import { groupDecks } from '#lib/decks.js';
	import type { CourseDeckItem, CourseDecksResponse, CreatePresentationResponse, DeckListing } from '#lib/types.js';
	import Badge from '../Badge.svelte';
	import Button from '../Button.svelte';
	import Dialog from '../Dialog.svelte';
	import CopyDecksDialog from './CopyDecksDialog.svelte';

	interface Props {
		courseId: string;
		archived: boolean;
		/** The course's running presentation, if any (from the course detail). */
		livePresentationId: number | null;
		/** Reloads the course detail, e.g. after a start was refused with ALREADY_LIVE. */
		refreshCourse: () => Promise<void>;
	}
	let { courseId, archived, livePresentationId, refreshCourse }: Props = $props();

	const base = $derived(`/courses/${encodeURIComponent(courseId)}`);

	let decks = $state<CourseDeckItem[] | null>(null);
	let error = $state<string | null>(null);
	let busy = $state<string | null>(null);

	let copySlugs = $state<string[]>([]);
	let copyOpen = $state(false);

	let removing = $state<CourseDeckItem | null>(null);
	let removeOpen = $state(false);

	let addOpen = $state(false);
	let repo = $state<DeckListing | null>(null);
	let addError = $state<string | null>(null);
	let filter = $state('');

	let liveOpen = $state(false);

	const titleOf = (slug: string) => decks?.find((d) => d.slug === slug)?.title ?? slug;
	const available = $derived((repo?.decks ?? []).filter((d) => !(d.error && d.slideCount === 0) && !decks?.some((x) => x.slug === d.slug)));
	const addGroups = $derived(groupDecks(available, filter));
	const msg = (e: unknown, fallback: string) => (e instanceof ApiError ? e.message : fallback);

	async function load() {
		try {
			decks = (await api<CourseDecksResponse>(`${base}/decks`)).decks;
			error = null;
		} catch (e) {
			error = msg(e, 'Could not load the decks.');
		}
	}
	onMount(load);

	async function reorder(i: number, delta: -1 | 1) {
		if (!decks) return;
		const next = move(decks, i, delta);
		if (next === decks) return;
		decks = next;
		try {
			await api(`${base}/decks/order`, { method: 'PUT', body: { slugs: next.map((d) => d.slug) } });
			error = null;
		} catch (e) {
			error = msg(e, 'Could not save the order.');
			await load();
		}
	}

	async function saveUnlocked(d: CourseDeckItem, input: HTMLInputElement) {
		const n = parseUnlocked(input.value, d.slideCount);
		if (n === null || n === d.unlockedTo) {
			input.value = String(d.unlockedTo);
			return;
		}
		input.value = String(n);
		try {
			await api(`${base}/decks/${encodeURIComponent(d.slug)}`, { method: 'PATCH', body: { unlockedTo: n } });
			d.unlockedTo = n;
			error = null;
		} catch (e) {
			input.value = String(d.unlockedTo);
			error = msg(e, 'Could not save “Unlocked to”.');
		}
	}

	async function present(d: CourseDeckItem) {
		busy = d.slug;
		error = null;
		try {
			const res = await api<CreatePresentationResponse>(`${base}/presentations`, { method: 'POST', body: { slug: d.slug } });
			await goto(`/presentations/${res.id}`);
		} catch (e) {
			busy = null;
			if (e instanceof ApiError && e.code === 'ALREADY_LIVE') {
				await refreshCourse();
				liveOpen = true;
			} else {
				error = msg(e, 'Could not start the presentation.');
			}
		}
	}

	function askCopy(slugs: string[]) {
		copySlugs = slugs;
		copyOpen = true;
	}

	function askRemove(d: CourseDeckItem) {
		removing = d;
		removeOpen = true;
	}

	async function remove() {
		if (!removing) return;
		busy = removing.slug;
		try {
			await api(`${base}/decks/${encodeURIComponent(removing.slug)}`, { method: 'DELETE' });
			removeOpen = false;
			await load();
		} catch (e) {
			removeOpen = false;
			error = msg(e, 'Could not remove the deck.');
		} finally {
			busy = null;
		}
	}

	async function openAdd() {
		addOpen = true;
		filter = '';
		addError = null;
		try {
			repo = await api<DeckListing>('/teacher/decks');
		} catch (e) {
			addError = msg(e, 'Could not load the decks.');
		}
	}

	async function add(slug: string) {
		busy = slug;
		try {
			await api(`${base}/decks`, { method: 'POST', body: { slug } });
			addOpen = false;
			await load();
		} catch (e) {
			addError = msg(e, 'Could not add the deck.');
		} finally {
			busy = null;
		}
	}
</script>

{#if archived}
	<p class="t-body-m readonly">This school year is archived. Decks are read-only; you can still copy them to your current courses.</p>
{/if}
{#if error}<p class="t-body-m notice" role="alert">{error}</p>{/if}

{#if decks}
	<div class="toolbar">
		<p class="t-body-s muted">
			Students see decks from top to bottom. A deck appears once at least one slide is unlocked.
		</p>
		<div class="toolbar-actions">
			{#if decks.length > 0}
				<Button variant="ghost" onclick={() => askCopy(decks!.map((d) => d.slug))}>Copy all to…</Button>
			{/if}
			{#if !archived}<Button variant="secondary" onclick={openAdd}>Add deck</Button>{/if}
		</div>
	</div>

	{#if decks.length === 0}
		<div class="empty">
			<h2 class="t-h3">No decks yet</h2>
			<p class="t-body-m">{archived ? 'This course had no decks.' : 'Add a deck from your slide repository.'}</p>
		</div>
	{:else}
		<ul class="decks">
			{#each decks as d, i (d.slug)}
				<li class="deck" class:broken={!!d.error || d.missing}>
					{#if !archived}
						<div class="order">
							<button type="button" aria-label="Move “{d.title}” up" disabled={i === 0} onclick={() => reorder(i, -1)}>↑</button>
							<button type="button" aria-label="Move “{d.title}” down" disabled={i === decks.length - 1} onclick={() => reorder(i, 1)}>↓</button>
						</div>
					{/if}
					<div class="info">
						<h3 class="t-label-m">{d.title}</h3>
						<p class="t-body-s muted">
							<span class="t-code-m">{d.slug}</span>{#if d.exerciseSlideCount > 0} · {d.exerciseSlideCount} exercise slide{d.exerciseSlideCount === 1 ? '' : 's'}{/if}
						</p>
						{#if d.missing}<p class="t-body-s err">This deck is no longer in the slide repository.</p>
						{:else if d.error}<p class="t-body-s err">{d.error}</p>{/if}
					</div>
					<div class="controls">
						{#if d.unlockedTo === 0}<Badge>Hidden</Badge>{/if}
						{#if d.missing}<Badge tone="incorrect">Missing</Badge>{:else if d.error}<Badge tone="incorrect">Has errors</Badge>{/if}
						<label class="unlock t-body-s">
							Unlocked to
							<input
								type="number"
								min="0"
								max={d.slideCount}
								value={d.unlockedTo}
								disabled={archived || d.missing}
								aria-label="Unlocked to slide, “{d.title}”"
								onchange={(e) => saveUnlocked(d, e.currentTarget)}
							/>
							of {d.slideCount}
						</label>
						{#if !d.missing}<Button variant="ghost" onclick={() => askCopy([d.slug])}>Copy to…</Button>{/if}
						{#if !archived}
							{#if !d.missing}
								<Button variant="secondary" loading={busy === d.slug} onclick={() => present(d)}>Present</Button>
							{/if}
							<Button variant="ghost" onclick={() => askRemove(d)}>Remove</Button>
						{/if}
					</div>
				</li>
			{/each}
		</ul>
	{/if}
{:else if !error}
	<p class="t-body-m muted">Loading…</p>
{/if}

<CopyDecksDialog bind:open={copyOpen} {courseId} slugs={copySlugs} {titleOf} />

<Dialog bind:open={removeOpen} title="Remove this deck from the course?" width={440}>
	<p class="t-body-m">
		“{removing?.title}” disappears for the students of this course. The deck itself and past presentations are not deleted.
	</p>
	<div class="dialog-actions">
		<Button variant="ghost" onclick={() => (removeOpen = false)}>Cancel</Button>
		<Button variant="danger" loading={busy === removing?.slug} onclick={remove}>Remove deck</Button>
	</div>
</Dialog>

<Dialog bind:open={addOpen} title="Add a deck" width={520}>
	{#if addError}<p class="t-body-m err" role="alert">{addError}</p>{/if}
	{#if repo}
		{#if available.length === 0}
			<p class="t-body-m muted">All decks of your slide repository are already in this course.</p>
		{:else}
			<input class="filter t-body-m" type="search" placeholder="Filter by title, folder or slug" aria-label="Filter decks" bind:value={filter} />
			<div class="picker">
				{#each addGroups as group (group.label)}
					<h4 class="t-label-s group-title">{group.label}</h4>
					<ul>
						{#each group.decks as d (d.path)}
							<li>
								<div>
									<strong class="t-label-m">{d.title}</strong>
									<span class="t-code-m muted">{d.slug}</span>
								</div>
								<Button variant="secondary" loading={busy === d.slug} onclick={() => add(d.slug)}>Add</Button>
							</li>
						{/each}
					</ul>
				{:else}
					<p class="t-body-m muted">No deck matches “{filter}”.</p>
				{/each}
			</div>
		{/if}
	{:else if !addError}
		<p class="t-body-m muted">Loading…</p>
	{/if}
	<div class="dialog-actions"><Button variant="ghost" onclick={() => (addOpen = false)}>Close</Button></div>
</Dialog>

<Dialog bind:open={liveOpen} title="This course is already presenting" width={440}>
	<p class="t-body-m">Only one presentation can run per course. End the running one before starting another deck.</p>
	<div class="dialog-actions">
		<Button variant="ghost" onclick={() => (liveOpen = false)}>Close</Button>
		{#if livePresentationId != null}
			<Button href="/presentations/{livePresentationId}">Open running presentation</Button>
		{/if}
	</div>
</Dialog>

<style>
	.muted {
		color: var(--color-text-muted);
	}
	.err {
		color: var(--color-text-danger);
	}
	.notice,
	.readonly {
		margin-bottom: var(--space-4);
		padding: var(--space-3) var(--space-4);
		border-radius: var(--radius-md);
	}
	.notice {
		background: var(--color-bg-incorrect);
		color: var(--color-text-danger);
	}
	.readonly {
		background: var(--color-bg-subtle);
		color: var(--color-text-secondary);
	}
	.toolbar {
		display: flex;
		align-items: center;
		justify-content: space-between;
		gap: var(--space-4);
		flex-wrap: wrap;
		margin-bottom: var(--space-4);
	}
	.toolbar p {
		max-width: 360px;
	}
	.toolbar-actions,
	.controls {
		display: flex;
		align-items: center;
		flex-wrap: wrap;
		gap: var(--space-3);
	}
	.decks {
		display: flex;
		flex-direction: column;
		gap: var(--space-3);
		margin: 0;
		padding: 0;
		list-style: none;
	}
	.deck {
		display: flex;
		align-items: center;
		flex-wrap: wrap;
		gap: var(--space-4);
		padding: var(--space-4) var(--space-5);
		border: var(--border-width-thin) solid var(--color-border-default);
		border-radius: var(--radius-lg);
		background: var(--color-bg-surface);
	}
	.deck.broken {
		border-color: var(--color-border-incorrect);
	}
	.info {
		flex: 1 1 240px;
		min-width: 0;
	}
	.controls {
		flex: 0 0 auto;
		justify-content: flex-end;
	}
	.order {
		display: flex;
		flex-direction: column;
		gap: 2px;
	}
	.order button {
		width: 28px;
		height: 24px;
		padding: 0;
		border: var(--border-width-thin) solid var(--color-border-default);
		border-radius: var(--radius-sm);
		background: var(--color-bg-surface);
		color: var(--color-text-secondary);
		cursor: pointer;
	}
	.order button:hover:not(:disabled) {
		background: var(--color-bg-subtle);
	}
	.order button:disabled {
		opacity: 0.35;
		cursor: not-allowed;
	}
	.unlock {
		display: flex;
		align-items: center;
		gap: var(--space-2);
		color: var(--color-text-muted);
	}
	.unlock input {
		width: 64px;
		height: 32px;
		padding: 0 var(--space-2);
		border: var(--border-width-default) solid var(--color-border-strong);
		border-radius: var(--radius-sm);
		background: var(--color-bg-surface);
		color: var(--color-text-primary);
		font: 700 15px/20px var(--font-mono);
		text-align: center;
	}
	.unlock input:disabled {
		background: var(--color-bg-subtle);
	}
	.empty {
		padding: var(--space-10) var(--space-6);
		border: var(--border-width-thin) dashed var(--color-border-strong);
		border-radius: var(--radius-lg);
		background: var(--color-bg-surface);
		text-align: center;
	}
	.filter {
		width: 100%;
		height: 40px;
		margin-bottom: var(--space-3);
		padding: 0 var(--space-3);
		border: var(--border-width-default) solid var(--color-border-strong);
		border-radius: var(--radius-sm);
		background: var(--color-bg-surface);
		color: var(--color-text-primary);
	}
	.picker {
		max-height: 360px;
		overflow-y: auto;
	}
	.picker ul {
		display: flex;
		flex-direction: column;
		gap: var(--space-2);
		margin: 0;
		padding: 0;
		list-style: none;
	}
	.group-title {
		margin: var(--space-3) 0 var(--space-2);
		color: var(--color-text-muted);
	}
	.picker li {
		display: flex;
		align-items: center;
		justify-content: space-between;
		gap: var(--space-3);
	}
	.picker strong {
		display: block;
	}
	.dialog-actions {
		display: flex;
		justify-content: flex-end;
		gap: var(--space-3);
	}
</style>
