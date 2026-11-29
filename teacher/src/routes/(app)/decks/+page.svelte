<script lang="ts">
	import { goto } from '$app/navigation';
	import { onMount } from 'svelte';
	import { api } from '#lib/api.js';
	import { errorText, t } from '#lib/i18n/index.svelte.js';
	import { relativeTime } from '#lib/courses.js';
	import Badge from '#lib/components/Badge.svelte';
	import Button from '#lib/components/Button.svelte';
	import PageHeader from '#lib/components/PageHeader.svelte';
	import { groupDecks } from '#lib/decks.js';
	import type { CreatePresentationResponse, DeckListing, PresentationListItem, SyncResult } from '#lib/types.js';

	let listing = $state<DeckListing | null>(null);
	let running = $state<PresentationListItem[]>([]);
	let loadError = $state<string | null>(null);
	let syncing = $state(false);
	let syncMessage = $state<{ tone: 'ok' | 'error'; text: string } | null>(null);
	let starting = $state<string | null>(null);
	let startError = $state<string | null>(null);

	const groups = $derived(groupDecks(listing?.decks ?? []));
	const liveByDeck = $derived(new Map(running.map((p) => [p.deckSlug, p])));

	async function load() {
		try {
			const [decks, pres] = await Promise.all([
				api<DeckListing>('/teacher/decks'),
				api<{ presentations: PresentationListItem[] }>('/teacher/presentations')
			]);
			listing = decks;
			running = pres.presentations;
			loadError = null;
		} catch (e) {
			loadError = errorText(e, t.decks.loadFailed);
		}
	}
	onMount(load);

	async function sync() {
		syncing = true;
		syncMessage = null;
		try {
			const res = await api<SyncResult>('/teacher/decks/sync', { method: 'POST', body: {} });
			listing = res;
			syncMessage = { tone: 'ok', text: res.message ?? t.decks.syncDefault };
		} catch (e) {
			syncMessage = { tone: 'error', text: errorText(e, t.decks.syncFailed) };
		} finally {
			syncing = false;
		}
	}

	async function present(slug: string) {
		starting = slug;
		startError = null;
		try {
			const res = await api<CreatePresentationResponse>('/teacher/presentations', { method: 'POST', body: { deck: slug } });
			await goto(`/presentations/${res.id}`);
		} catch (e) {
			startError = errorText(e, t.decks.startFailed);
			starting = null;
		}
	}

</script>

<svelte:head><title>{t.common.pageTitle(t.decks.title)}</title></svelte:head>

<PageHeader title={t.decks.title} subtitle={t.decks.subtitle}>
	{#snippet actions()}
		{#if listing}
			<span class="t-body-s synced">
				{t.decks.synced(relativeTime(listing.syncedAt), listing.commit ? listing.commit.slice(0, 7) : undefined)}
			</span>
		{/if}
		<Button variant="secondary" loading={syncing} onclick={sync}>{t.decks.syncNow}</Button>
	{/snippet}
</PageHeader>

{#if syncMessage}
	<p class="t-body-m notice" class:error={syncMessage.tone === 'error'} role={syncMessage.tone === 'error' ? 'alert' : 'status'}>
		{syncMessage.text}
	</p>
{/if}
{#if startError}<p class="t-body-m notice error" role="alert">{startError}</p>{/if}
{#if loadError}<p class="t-body-m notice error" role="alert">{loadError}</p>{/if}

{#if listing}
	{#if listing.decks.length === 0}
		<div class="empty">
			<h2 class="t-h3">{t.decks.emptyTitle}</h2>
			<p class="t-body-m">{t.decks.emptyText}</p>
		</div>
	{:else}
		{#each groups as group (group.label)}
			<section class="group">
				<h2 class="t-label-m group-title">{group.label}</h2>
			<ul class="decks">
				{#each group.decks as deck (deck.path)}
					{@const live = liveByDeck.get(deck.slug)}
					<li class="deck" class:broken={!!deck.error}>
						<div class="info">
							<h3 class="t-label-l">{deck.title}</h3>
							<p class="t-body-s meta">
								<span class="t-code-m slug">{deck.slug}</span> · {deck.path.split('/').at(-1)}
								{#if deck.slideCount === 0}· {t.decks.notLoaded}
								{:else}· {t.common.slides(deck.slideCount)}{#if deck.exerciseSlideCount > 0} · {t.common.exerciseSlides(deck.exerciseSlideCount)}{/if}{/if}
							</p>
							{#if deck.error}<p class="t-body-s error-text">{deck.error}</p>{/if}
						</div>
						<div class="actions">
							{#if deck.error && deck.slideCount === 0}
								<Badge tone="incorrect">{t.decks.cantLoad}</Badge>
							{:else}
								{#if deck.error}<Badge tone="incorrect">{t.decks.newestHasErrors}</Badge>{:else}
									<Button variant="ghost" href="/decks/{deck.slug}/print">{t.decks.pdf}</Button>
								{/if}
								{#if live}
									<Badge tone="live" dot>{t.common.presentingNow}</Badge>
									<Button href="/presentations/{live.id}">{t.common.openControl}</Button>
								{:else}
									<Button variant="secondary" loading={starting === deck.slug} onclick={() => present(deck.slug)}>{t.common.present}</Button>
								{/if}
							{/if}
						</div>
					</li>
				{/each}
			</ul>
			</section>
		{/each}
	{/if}
	<p class="t-body-s footnote">{t.decks.footnote}</p>
{:else if !loadError}
	<p class="t-body-m muted">{t.common.loading}</p>
{/if}

<style>
	.synced,
	.muted,
	.meta,
	.footnote {
		color: var(--color-text-muted);
	}
	.notice {
		margin-bottom: var(--space-4);
		padding: var(--space-3) var(--space-4);
		border-radius: var(--radius-md);
		background: var(--color-bg-correct);
		color: var(--color-text-correct);
	}
	.notice.error {
		background: var(--color-bg-incorrect);
		color: var(--color-text-danger);
	}
	.group + .group {
		margin-top: var(--space-6);
	}
	.group-title {
		margin-bottom: var(--space-3);
		color: var(--color-text-muted);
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
	.slug {
		font-size: 14px;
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
	.footnote {
		max-width: 520px;
		margin-top: var(--space-6);
	}
	.empty {
		display: flex;
		flex-direction: column;
		gap: var(--space-2);
		padding: var(--space-10) var(--space-6);
		border: var(--border-width-thin) dashed var(--color-border-strong);
		border-radius: var(--radius-lg);
		background: var(--color-bg-surface);
		text-align: center;
	}
	.empty p {
		color: var(--color-text-muted);
	}
</style>
