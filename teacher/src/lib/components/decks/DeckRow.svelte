<script lang="ts">
	import { deckActions } from '#lib/deckAccess.js';
	import { relativeTime } from '#lib/decks.js';
	import { t } from '#lib/i18n/index.svelte.js';
	import type { DeckSummary, PresentationListItem } from '#lib/types.js';
	import Badge from '../Badge.svelte';
	import Button from '../Button.svelte';
	import Icon from '../Icon.svelte';
	import Menu, { type MenuItem } from '../Menu.svelte';

	interface Props {
		deck: DeckSummary;
		live?: PresentationListItem;
		starting: boolean;
		onpresent: () => void;
		onduplicate: () => void;
		onrename: () => void;
		onfolder: () => void;
		onhistory: () => void;
		onmembers: () => void;
		ondownload: (kind: 'md' | 'zip') => void;
		ondelete: () => void;
	}
	let { deck, live, starting, onpresent, onduplicate, onrename, onfolder, onhistory, onmembers, ondownload, ondelete }: Props = $props();

	let menuOpen = $state(false);
	let menuPos = $state({ x: 0, y: 0 });
	const can = $derived(deckActions(deck.access, deck.public));
	const items = $derived<MenuItem[]>([
		{ label: t.decks.duplicate, onselect: onduplicate },
		...(can.rename ? [{ label: t.decks.rename, onselect: onrename }] : []),
		...(can.changeFolder ? [{ label: t.decks.changeFolder, onselect: onfolder }] : []),
		{ label: t.decks.versions.menu, onselect: onhistory },
		...(can.openShare
			? [{ label: can.viewMembers ? t.decks.members.menuOwner : t.decks.members.menuPublicLink, onselect: onmembers }]
			: []),
		{ label: t.decks.downloadMd, onselect: () => ondownload('md') },
		{ label: t.decks.downloadZip, onselect: () => ondownload('zip') },
		...(can.delete ? [{ label: t.decks.delete, danger: true, onselect: ondelete }] : [])
	]);

	function toggle(e: MouseEvent) {
		const r = (e.currentTarget as HTMLElement).getBoundingClientRect();
		menuPos = { x: r.right - 200, y: r.bottom + 4 };
		menuOpen = !menuOpen;
	}

	const folderName = $derived(deck.folder === '' ? t.decks.topLevel : deck.folder);
	const edited = $derived(
		deck.source === 'import' && deck.updatedBy === null
			? t.decks.imported(relativeTime(deck.updatedAt))
			: deck.updatedVia === 'agent'
				? t.decks.editedByAgent(relativeTime(deck.updatedAt), deck.updatedBy)
				: t.decks.editedBy(relativeTime(deck.updatedAt), deck.updatedBy)
	);
	const unloadable = $derived(!!deck.error && deck.slideCount === 0);
</script>

<li class="deck" class:broken={!!deck.error}>
	<div class="info">
		<div class="heading">
			<h3 class="t-label-l"><a href="/decks/{deck.slug}/edit">{deck.title}</a></h3>
			<Badge tone={deck.access === 'use' ? 'neutral' : 'info'}>{t.decks.access.badge[deck.access]}</Badge>
			{#if deck.public}<Badge tone="correct">{t.decks.publicLink.badge}</Badge>{/if}
		</div>
		<p class="t-body-s meta">
			{folderName}
			{#if deck.access !== 'owner' && deck.owner}· {t.decks.access.ownedBy(deck.owner)}{/if}
			{#if deck.slideCount === 0}· {t.decks.notLoaded}
			{:else}· {t.common.slides(deck.slideCount)}{#if deck.exerciseSlideCount > 0} · {t.common.exerciseSlides(deck.exerciseSlideCount)}{/if}{/if}
			· {edited}
		</p>
		{#if deck.error}<p class="t-body-s error-text">{deck.error}</p>{/if}
	</div>
	<div class="actions">
		<Badge tone={deck.courses > 0 ? 'info' : 'neutral'}>{deck.courses > 0 ? t.decks.inCourses(deck.courses) : t.decks.notAssigned}</Badge>
		{#if unloadable}
			<Badge tone="incorrect">{t.decks.cantLoad}</Badge>
		{:else if deck.error}
			<Badge tone="incorrect">{t.decks.newestHasErrors}</Badge>
		{:else}
			<Button variant="ghost" href="/decks/{deck.slug}/print">{t.decks.pdf}</Button>
		{/if}
		<Button variant="secondary" href="/decks/{deck.slug}/edit">{can.edit ? t.decks.edit : t.decks.access.view}</Button>
		{#if !unloadable}
			{#if live}
				<Badge tone="live" dot>{t.common.presentingNow}</Badge>
				<Button href="/presentations/{live.id}">{t.common.openControl}</Button>
			{:else}
				<Button loading={starting} onclick={onpresent}>{t.common.present}</Button>
			{/if}
		{/if}
		<button type="button" class="more" aria-label={t.decks.menuFor(deck.title)} aria-haspopup="menu" aria-expanded={menuOpen} onclick={toggle}>
			<Icon name="more" size={18} />
		</button>
		<Menu open={menuOpen} {items} label={t.decks.menuFor(deck.title)} pos={menuPos} onclose={() => (menuOpen = false)} />
	</div>
</li>

<style>
	.deck {
		display: flex;
		align-items: center;
		justify-content: space-between;
		gap: var(--space-4);
		padding: var(--space-5) var(--space-6);
		border: var(--border-width-thin) solid var(--color-border-default);
		border-radius: var(--radius-lg);
		background: var(--color-bg-surface);
	}
	.deck.broken {
		border-color: var(--color-border-incorrect);
	}
	.info {
		display: flex;
		flex-direction: column;
		gap: 2px;
		min-width: 0;
	}
	.heading {
		display: flex;
		flex-wrap: wrap;
		align-items: center;
		gap: var(--space-2);
	}
	h3 a {
		color: inherit;
		text-decoration: none;
	}
	h3 a:hover {
		text-decoration: underline;
	}
	.meta {
		color: var(--color-text-muted);
	}
	.error-text {
		margin-top: var(--space-1);
		color: var(--color-text-incorrect);
	}
	.actions {
		display: flex;
		align-items: center;
		gap: var(--space-3);
		flex-shrink: 0;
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
	@media (max-width: 900px) {
		.deck {
			flex-direction: column;
			align-items: flex-start;
		}
		.actions {
			flex-wrap: wrap;
		}
	}
</style>
