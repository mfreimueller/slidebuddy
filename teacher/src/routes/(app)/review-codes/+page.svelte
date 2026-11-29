<script lang="ts">
	import { onMount } from 'svelte';
	import { api } from '#lib/api.js';
	import { errorText, formatDate, formatTime, t } from '#lib/i18n/index.svelte.js';
	import { copyText, formatCode, moodleLine } from '#lib/codes.js';
	import Badge from '#lib/components/Badge.svelte';
	import Button from '#lib/components/Button.svelte';
	import Dialog from '#lib/components/Dialog.svelte';
	import PageHeader from '#lib/components/PageHeader.svelte';
	import type { ReviewCodeListItem } from '#lib/types.js';

	let codes = $state<ReviewCodeListItem[] | null>(null);
	let error = $state<string | null>(null);
	let copiedId = $state<number | null>(null);
	let confirming = $state<ReviewCodeListItem | null>(null);
	let confirmOpen = $state(false);
	let revoking = $state(false);

	async function load() {
		try {
			codes = await api<ReviewCodeListItem[]>('/teacher/review-codes');
			error = null;
		} catch (e) {
			error = errorText(e, t.reviewCodes.loadFailed);
		}
	}
	onMount(load);

	async function copy(rc: ReviewCodeListItem) {
		if (await copyText(moodleLine(rc.deckTitle, rc.code))) {
			copiedId = rc.id;
			setTimeout(() => (copiedId = null), 2000);
		} else {
			error = t.common.copyBlocked;
		}
	}

	function askRevoke(rc: ReviewCodeListItem) {
		confirming = rc;
		confirmOpen = true;
	}

	async function revoke() {
		if (!confirming) return;
		revoking = true;
		try {
			await api(`/teacher/review-codes/${confirming.id}`, { method: 'DELETE' });
			confirmOpen = false;
			await load();
		} catch (e) {
			error = errorText(e, t.reviewCodes.revokeFailed);
			confirmOpen = false;
		} finally {
			revoking = false;
		}
	}

	const day = (iso: string) => formatDate(iso, { day: 'numeric', month: 'short' });
	const time = (iso: string) => formatTime(iso);
	function created(iso: string): string {
		return new Date(iso).toDateString() === new Date().toDateString() ? t.time.today(time(iso)) : day(iso);
	}
</script>

<svelte:head><title>{t.common.pageTitle(t.reviewCodes.title)}</title></svelte:head>

<PageHeader title={t.reviewCodes.title} subtitle={t.reviewCodes.subtitle} />

{#if error}<p class="t-body-m notice" role="alert">{error}</p>{/if}

{#if codes}
	{#if codes.length === 0}
		<div class="empty">
			<h2 class="t-h3">{t.reviewCodes.emptyTitle}</h2>
			<p class="t-body-m">{t.reviewCodes.emptyText}</p>
		</div>
	{:else}
		<ul class="codes">
			{#each codes as rc (rc.id)}
				<li class="row" class:revoked={!!rc.revokedAt}>
					<span class="t-code-l code">{formatCode(rc.code)}</span>
					<div class="info">
						<h2 class="t-label-m">{rc.deckTitle}</h2>
						<p class="t-body-s meta">
							{rc.label ? `${rc.label} · ` : ''}{t.reviewCodes.slidesRange(rc.maxSlide)} · {t.reviewCodes.createdAt(created(rc.createdAt))}{#if rc.revokedAt} · {t.reviewCodes.revokedAt(day(rc.revokedAt))}{/if}
						</p>
					</div>
					<div class="actions">
						{#if rc.revokedAt}
							<Badge>{t.reviewCodes.revoked}</Badge>
						{:else}
							<Badge tone="correct">{t.reviewCodes.active}</Badge>
							<Button variant="ghost" onclick={() => copy(rc)}>{copiedId === rc.id ? t.common.copied : t.reviewCodes.copy}</Button>
							<Button variant="secondary" onclick={() => askRevoke(rc)}>{t.reviewCodes.revoke}</Button>
						{/if}
					</div>
				</li>
			{/each}
		</ul>
	{/if}
{:else if !error}
	<p class="t-body-m meta">{t.common.loading}</p>
{/if}

<Dialog bind:open={confirmOpen} title={t.reviewCodes.revokeTitle} width={440}>
	<p class="t-body-m">
		{#if confirming}<strong class="t-code-l">{formatCode(confirming.code)}</strong> {t.reviewCodes.revokeAfter}{/if}
	</p>
	<div class="dialog-actions">
		<Button variant="ghost" onclick={() => (confirmOpen = false)}>{t.common.cancel}</Button>
		<Button variant="danger" loading={revoking} onclick={revoke}>{t.reviewCodes.revokeConfirm}</Button>
	</div>
</Dialog>

<style>
	.meta {
		color: var(--color-text-muted);
	}
	.notice {
		margin-bottom: var(--space-4);
		padding: var(--space-3) var(--space-4);
		border-radius: var(--radius-md);
		background: var(--color-bg-incorrect);
		color: var(--color-text-danger);
	}
	.codes {
		display: flex;
		flex-direction: column;
		gap: var(--space-3);
		margin: 0;
		padding: 0;
		list-style: none;
	}
	.row {
		display: flex;
		align-items: center;
		gap: var(--space-6);
		padding: var(--space-4) var(--space-6);
		border: var(--border-width-thin) solid var(--color-border-default);
		border-radius: var(--radius-lg);
		background: var(--color-bg-surface);
	}
	.row.revoked {
		color: var(--color-text-muted);
	}
	.code {
		min-width: 110px;
		font-weight: 700;
	}
	.info {
		flex: 1;
		min-width: 0;
	}
	.actions {
		display: flex;
		align-items: center;
		gap: var(--space-3);
	}
	.dialog-actions {
		display: flex;
		justify-content: flex-end;
		gap: var(--space-3);
	}
	.empty {
		padding: var(--space-10) var(--space-6);
		border: var(--border-width-thin) dashed var(--color-border-strong);
		border-radius: var(--radius-lg);
		background: var(--color-bg-surface);
		text-align: center;
	}
	@media (max-width: 700px) {
		.row {
			flex-wrap: wrap;
			gap: var(--space-3);
		}
	}
</style>
