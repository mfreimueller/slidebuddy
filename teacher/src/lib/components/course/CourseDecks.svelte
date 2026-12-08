<script lang="ts">
	import { goto } from '$app/navigation';
	import { onMount } from 'svelte';
	import { api, ApiError } from '#lib/api.js';
	import { errorText, t } from '#lib/i18n/index.svelte.js';
	import { move, parseUnlocked } from '#lib/courses.js';
	import { groupDecks, inFolder } from '#lib/decks.js';
	import { filterByAccess, type DeckFilter } from '#lib/deckAccess.js';
	import type { CourseDeckItem, CourseDecksResponse, CreatePresentationResponse, DeckListing } from '#lib/types.js';
	import Badge from '../Badge.svelte';
	import Button from '../Button.svelte';
	import Dialog from '../Dialog.svelte';
	import Icon from '../Icon.svelte';
	import Menu, { type MenuItem } from '../Menu.svelte';
	import DeckFilters from '../decks/DeckFilters.svelte';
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
	let access = $state<DeckFilter>('all');
	let folderPath = $state<string[]>([]);
	let selected = $state<string[]>([]);
	let adding = $state(false);

	let liveOpen = $state(false);

	const titleOf = (slug: string) => decks?.find((d) => d.slug === slug)?.title ?? slug;
	const available = $derived((repo?.decks ?? []).filter((d) => !(d.error && d.slideCount === 0) && !decks?.some((x) => x.slug === d.slug)));
	const visibleAvailable = $derived(filterByAccess(available, access).filter((d) => inFolder(d, folderPath)));
	const addGroups = $derived(groupDecks(visibleAvailable, filter));

	// One shared "…" menu for the deck rows.
	let menuDeck = $state<CourseDeckItem | null>(null);
	let menuOpen = $state(false);
	let menuPos = $state({ x: 0, y: 0 });
	const menuItems = (d: CourseDeckItem): MenuItem[] => [
		...(!archived && !d.missing && d.unlockedTo < d.totalSlides ? [{ label: t.courseDecks.unlockAll, onselect: () => unlockAll(d) }] : []),
		...(d.missing ? [] : [{ label: t.courseDecks.copyTo, onselect: () => askCopy([d.slug]) }]),
		...(archived ? [] : [{ label: t.courseDecks.remove, danger: true, onselect: () => askRemove(d) }])
	];
	function toggleMenu(e: MouseEvent, d: CourseDeckItem) {
		const r = (e.currentTarget as HTMLElement).getBoundingClientRect();
		menuPos = { x: r.right - 200, y: r.bottom + 4 };
		menuOpen = menuDeck?.slug === d.slug ? !menuOpen : true;
		menuDeck = d;
	}
	const msg = errorText;

	async function load() {
		try {
			decks = (await api<CourseDecksResponse>(`${base}/decks`)).decks;
			error = null;
		} catch (e) {
			error = msg(e, t.courseDecks.loadFailed);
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
			error = msg(e, t.courseDecks.orderFailed);
			await load();
		}
	}

	async function saveUnlocked(d: CourseDeckItem, input: HTMLInputElement) {
		const n = parseUnlocked(input.value, d.totalSlides);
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
			error = msg(e, t.courseDecks.unlockedFailed);
		}
	}

	async function unlockAll(d: CourseDeckItem) {
		if (d.unlockedTo === d.totalSlides) return;
		try {
			await api(`${base}/decks/${encodeURIComponent(d.slug)}`, { method: 'PATCH', body: { unlockedTo: d.totalSlides } });
			d.unlockedTo = d.totalSlides;
			error = null;
		} catch (e) {
			error = msg(e, t.courseDecks.unlockedFailed);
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
				error = msg(e, t.courseDecks.startFailed);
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
			error = msg(e, t.courseDecks.removeFailed);
		} finally {
			busy = null;
		}
	}

	async function openAdd() {
		addOpen = true;
		filter = '';
		access = 'all';
		folderPath = [];
		selected = [];
		addError = null;
		try {
			repo = await api<DeckListing>('/teacher/decks');
		} catch (e) {
			addError = msg(e, t.courseDecks.loadFailed);
		}
	}

	async function addSelected() {
		// Picker order (not click order), so the course order is predictable.
		const slugs = available.filter((d) => selected.includes(d.slug)).map((d) => d.slug);
		if (slugs.length === 0) return;
		adding = true;
		addError = null;
		try {
			for (const slug of slugs) {
				await api(`${base}/decks`, { method: 'POST', body: { slug } });
				selected = selected.filter((x) => x !== slug);
			}
			addOpen = false;
			await load();
		} catch (e) {
			addError = msg(e, t.courseDecks.addFailed);
			await load();
		} finally {
			adding = false;
		}
	}
</script>

{#if archived}
	<p class="t-body-m readonly">{t.courseDecks.archivedNote}</p>
{/if}
{#if error}<p class="t-body-m notice" role="alert">{error}</p>{/if}

{#if decks}
	<div class="toolbar">
		<p class="t-body-s muted">{t.courseDecks.intro} {t.courseDecks.exercisesHint}</p>
		<div class="toolbar-actions">
			{#if decks.length > 0}
				<Button variant="ghost" onclick={() => askCopy(decks!.map((d) => d.slug))}>{t.courseDecks.copyAll}</Button>
			{/if}
			{#if !archived}<Button variant="secondary" onclick={openAdd}>{t.courseDecks.add}</Button>{/if}
		</div>
	</div>

	{#if decks.length === 0}
		<div class="empty">
			<h2 class="t-h3">{t.courseDecks.emptyTitle}</h2>
			<p class="t-body-m">{archived ? t.courseDecks.emptyArchived : t.courseDecks.emptyAdd}</p>
		</div>
	{:else}
		<ul class="decks">
			{#each decks as d, i (d.slug)}
				<li class="deck" class:broken={!!d.error || d.missing}>
					{#if !archived}
						<div class="order">
							<button type="button" aria-label={t.courseDecks.moveUp(d.title)} disabled={i === 0} onclick={() => reorder(i, -1)}>↑</button>
							<button type="button" aria-label={t.courseDecks.moveDown(d.title)} disabled={i === decks.length - 1} onclick={() => reorder(i, 1)}>↓</button>
						</div>
					{/if}
					<div class="info">
						<h3 class="t-label-m">{d.title}</h3>
						<p class="t-body-s muted">
							<span class="t-code-m">{d.slug}</span>{#if d.exerciseSlideCount > 0} · {t.common.exerciseSlides(d.exerciseSlideCount)}{/if}
						</p>
						{#if d.missing}<p class="t-body-s err">{t.courseDecks.missingText}</p>
						{:else if d.error}<p class="t-body-s err">{d.error}</p>{/if}
					</div>
					<div class="controls">
						{#if d.unlockedTo === 0}<Badge>{t.courseDecks.hidden}</Badge>{/if}
						{#if d.missing}<Badge tone="incorrect">{t.courseDecks.missing}</Badge>{:else if d.error}<Badge tone="incorrect">{t.courseDecks.hasErrors}</Badge>{/if}
						<label class="unlock t-body-s">
							{t.courseDecks.unlockedTo}
							<input
								type="number"
								min="0"
								max={d.totalSlides}
								value={d.unlockedTo}
								disabled={archived || d.missing}
								aria-label={t.courseDecks.unlockedAria(d.title)}
								onchange={(e) => saveUnlocked(d, e.currentTarget)}
							/>
							{t.courseDecks.ofTotal(d.totalSlides)}
						</label>
						{#if !archived && !d.missing}
							<Button variant="secondary" loading={busy === d.slug} onclick={() => present(d)}>{t.common.present}</Button>
						{/if}
						{#if menuItems(d).length > 0}
							<button type="button" class="more" aria-label={t.decks.menuFor(d.title)} aria-haspopup="menu" aria-expanded={menuOpen && menuDeck?.slug === d.slug} onclick={(e) => toggleMenu(e, d)}>
								<Icon name="more" size={18} />
							</button>
						{/if}
					</div>
				</li>
			{/each}
		</ul>
	{/if}
{:else if !error}
	<p class="t-body-m muted">{t.common.loading}</p>
{/if}

<Menu
	open={menuOpen}
	items={menuDeck ? menuItems(menuDeck) : []}
	label={t.decks.menuFor(menuDeck?.title ?? '')}
	pos={menuPos}
	onclose={() => (menuOpen = false)}
/>

<CopyDecksDialog bind:open={copyOpen} {courseId} slugs={copySlugs} {titleOf} />

<Dialog bind:open={removeOpen} title={t.courseDecks.removeTitle} width={440}>
	<p class="t-body-m">
		{t.courseDecks.removeText(removing?.title ?? '')}
	</p>
	<div class="dialog-actions">
		<Button variant="ghost" onclick={() => (removeOpen = false)}>{t.common.cancel}</Button>
		<Button variant="danger" loading={busy === removing?.slug} onclick={remove}>{t.courseDecks.removeConfirm}</Button>
	</div>
</Dialog>

<Dialog bind:open={addOpen} title={t.courseDecks.addTitle} width={520}>
	{#if addError}<p class="t-body-m err" role="alert">{addError}</p>{/if}
	{#if repo}
		{#if available.length === 0}
			<p class="t-body-m muted">{t.courseDecks.allAdded}</p>
		{:else}
			<input class="filter t-body-m" type="search" placeholder={t.courseDecks.filterPlaceholder} aria-label={t.courseDecks.filterLabel} bind:value={filter} />
			<div class="pick-filters">
				<DeckFilters decks={available} bind:access bind:folderPath />
			</div>
			<div class="picker">
				{#each addGroups as group (group.label)}
					<h4 class="t-label-s group-title">{group.label}</h4>
					<ul>
						{#each group.decks as d (d.slug)}
							<li>
								<label>
									<input type="checkbox" value={d.slug} bind:group={selected} />
									<span>
										<strong class="t-label-m">{d.title}</strong>
										<span class="t-code-m muted">{d.slug}</span>
									</span>
								</label>
							</li>
						{/each}
					</ul>
				{:else}
					<p class="t-body-m muted">{filter.trim() === '' ? t.decks.access.emptyFilter : t.courseDecks.noMatch(filter)}</p>
				{/each}
			</div>
		{/if}
	{:else if !addError}
		<p class="t-body-m muted">{t.common.loading}</p>
	{/if}
	<div class="dialog-actions">
		<Button variant="ghost" onclick={() => (addOpen = false)}>{t.common.close}</Button>
		<Button disabled={selected.length === 0} loading={adding} onclick={addSelected}>{t.courseDecks.addSelected(selected.length)}</Button>
	</div>
</Dialog>

<Dialog bind:open={liveOpen} title={t.courseDecks.liveTitle} width={440}>
	<p class="t-body-m">{t.courseDecks.liveText}</p>
	<div class="dialog-actions">
		<Button variant="ghost" onclick={() => (liveOpen = false)}>{t.common.close}</Button>
		{#if livePresentationId != null}
			<Button href="/presentations/{livePresentationId}">{t.courseDecks.openRunning}</Button>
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
	.pick-filters {
		display: flex;
		flex-wrap: wrap;
		align-items: center;
		gap: var(--space-3);
		margin-bottom: var(--space-3);
	}
	.pick-filters:empty {
		display: none;
	}
	.more {
		display: grid;
		place-items: center;
		width: 36px;
		height: 36px;
		padding: 0;
		border: 0;
		border-radius: var(--radius-sm);
		background: none;
		color: var(--color-text-muted);
		cursor: pointer;
	}
	.more:hover {
		background: var(--color-bg-subtle);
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
	.picker label {
		display: flex;
		align-items: center;
		gap: var(--space-3);
		padding: var(--space-2) 0;
		cursor: pointer;
	}
	.picker input[type='checkbox'] {
		flex: 0 0 auto;
		width: 20px;
		height: 20px;
		accent-color: var(--color-bg-primary);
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
