<script lang="ts">
	import { tick } from 'svelte';
	import { api } from '#lib/api.js';
	import { auth } from '#lib/auth.svelte.js';
	import { deckActions, transferCandidates } from '#lib/deckAccess.js';
	import { errorText, t } from '#lib/i18n/index.svelte.js';
	import type { DeckMember, DeckSummary } from '#lib/types.js';
	import Badge from '../Badge.svelte';
	import Button from '../Button.svelte';
	import Dialog from '../Dialog.svelte';
	import TextField from '../TextField.svelte';

	interface Props {
		open: boolean;
		deck: Pick<DeckSummary, 'slug' | 'title' | 'access'> | null;
		/** Called after the members changed in a way the deck list shows (transfer, leaving). */
		ondone: () => void;
	}
	let { open = $bindable(), deck, ondone }: Props = $props();

	let members = $state<DeckMember[]>([]);
	let loaded = $state(false);
	let loadError = $state<string | null>(null);
	let email = $state('');
	let emailError = $state<string | null>(null);
	let error = $state<string | null>(null);
	let busy = $state<string | null>(null);
	/** A pending confirmation: handing the deck over, or leaving it. */
	let confirm = $state<{ kind: 'transfer'; member: DeckMember } | { kind: 'leave' } | null>(null);
	let confirmEl = $state<HTMLElement>();

	const actions = $derived(deckActions(deck?.access ?? 'use'));
	const myId = $derived(auth.teacher?.id ?? null);
	const candidates = $derived(transferCandidates(members));
	const base = $derived(deck ? `/teacher/decks/${encodeURIComponent(deck.slug)}/members` : '');

	// Fresh state every time the dialog opens.
	$effect(() => {
		if (!open || !deck) return;
		members = [];
		loaded = false;
		loadError = null;
		email = '';
		emailError = null;
		error = null;
		confirm = null;
		void load();
	});

	async function load() {
		try {
			members = await api<DeckMember[]>(base);
			loadError = null;
		} catch (e) {
			loadError = errorText(e, t.decks.members.loadFailed);
		} finally {
			loaded = true;
		}
	}

	async function ask(next: NonNullable<typeof confirm>) {
		confirm = next;
		error = null;
		await tick();
		confirmEl?.focus();
	}

	async function add(e: SubmitEvent) {
		e.preventDefault();
		const value = email.trim();
		if (value === '') {
			emailError = t.decks.members.emailRequired;
			return;
		}
		emailError = null;
		error = null;
		busy = 'add';
		try {
			const added = await api<DeckMember>(base, { method: 'POST', body: { email: value, role: 'editor' } });
			members = [...members, added];
			email = '';
		} catch (err) {
			emailError = errorText(err, t.decks.members.addFailed);
		} finally {
			busy = null;
		}
	}

	async function remove(m: DeckMember) {
		busy = `remove-${m.teacherId}`;
		error = null;
		try {
			await api(`${base}/${m.teacherId}`, { method: 'DELETE' });
			members = members.filter((x) => x.teacherId !== m.teacherId);
		} catch (err) {
			error = errorText(err, t.decks.members.removeFailed);
		} finally {
			busy = null;
		}
	}

	async function transfer() {
		if (confirm?.kind !== 'transfer') return;
		busy = 'confirm';
		error = null;
		try {
			await api(`${base}/transfer`, { method: 'POST', body: { teacherId: confirm.member.teacherId } });
			open = false;
			ondone();
		} catch (err) {
			error = errorText(err, t.decks.members.transferFailed);
		} finally {
			busy = null;
		}
	}

	async function leave() {
		if (myId === null) return;
		busy = 'confirm';
		error = null;
		try {
			await api(`${base}/${myId}`, { method: 'DELETE' });
			open = false;
			ondone();
		} catch (err) {
			error = errorText(err, t.decks.members.leaveFailed);
		} finally {
			busy = null;
		}
	}
</script>

<Dialog bind:open title={deck ? t.decks.members.title(deck.title) : t.decks.members.menuEditor} width={560}>
	{#if confirm}
		<div class="confirm" bind:this={confirmEl} tabindex="-1">
			{#if confirm.kind === 'transfer'}
				<h3 class="t-label-l">{t.decks.members.transferTitle}</h3>
				<p class="t-body-m">{t.decks.members.transferText(confirm.member.name || confirm.member.email)}</p>
			{:else}
				<h3 class="t-label-l">{t.decks.members.leaveTitle}</h3>
				<p class="t-body-m">{t.decks.members.leaveText}</p>
			{/if}
			{#if error}<p class="t-body-s error" role="alert">{error}</p>{/if}
			<div class="actions">
				<Button variant="secondary" onclick={() => (confirm = null)}>{t.decks.members.back}</Button>
				<Button variant="danger" loading={busy === 'confirm'} onclick={confirm.kind === 'transfer' ? transfer : leave}>
					{confirm.kind === 'transfer' ? t.decks.members.transferConfirm : t.decks.members.leaveConfirm}
				</Button>
			</div>
		</div>
	{:else}
		<p class="t-body-m muted">{t.decks.members.intro}</p>
		{#if loadError}
			<p class="t-body-s error" role="alert">{loadError}</p>
		{:else if !loaded}
			<p class="t-body-m muted">{t.common.loading}</p>
		{:else}
			<ul class="members" aria-label={t.decks.members.listLabel}>
				{#each members as m (m.teacherId)}
					<li>
						<div class="who">
							<span class="t-label-m">{m.name || m.email}{#if m.teacherId === myId} <span class="muted">({t.decks.members.you})</span>{/if}</span>
							<span class="t-body-s muted">{m.email}</span>
						</div>
						<Badge tone={m.role === 'owner' ? 'info' : 'neutral'}>{m.role === 'owner' ? t.decks.members.roleOwner : t.decks.members.roleEditor}</Badge>
						{#if actions.manageMembers && m.role === 'editor'}
							<Button variant="ghost" ariaLabel={t.decks.members.transferAria(m.name || m.email)} onclick={() => ask({ kind: 'transfer', member: m })}>
								{t.decks.members.transfer}
							</Button>
							<Button variant="ghost" ariaLabel={t.decks.members.removeAria(m.name || m.email)} loading={busy === `remove-${m.teacherId}`} onclick={() => remove(m)}>
								{t.decks.members.remove}
							</Button>
						{/if}
					</li>
				{/each}
			</ul>
		{/if}

		{#if actions.manageMembers}
			<form onsubmit={add}>
				<TextField label={t.decks.members.addLabel} type="email" autocomplete="off" placeholder={t.decks.members.addPlaceholder} bind:value={email} error={emailError} />
				<Button type="submit" loading={busy === 'add'}>{t.decks.members.add}</Button>
			</form>
		{:else}
			<p class="t-body-s muted">{t.decks.members.readOnlyNote}</p>
		{/if}
		{#if error}<p class="t-body-s error" role="alert">{error}</p>{/if}

		<div class="actions">
			{#if actions.leave && myId !== null}
				<Button variant="secondary" onclick={() => ask({ kind: 'leave' })}>{t.decks.members.leave}</Button>
			{/if}
			<Button variant="secondary" onclick={() => (open = false)}>{t.common.close}</Button>
		</div>
	{/if}
</Dialog>

<style>
	.muted {
		color: var(--color-text-muted);
	}
	.error {
		color: var(--color-text-danger);
	}
	.members {
		display: flex;
		flex-direction: column;
		margin: 0;
		padding: 0;
		list-style: none;
	}
	.members li {
		display: flex;
		align-items: center;
		gap: var(--space-3);
		padding: var(--space-3) 0;
		border-bottom: var(--border-width-thin) solid var(--color-border-default);
	}
	.who {
		display: flex;
		flex: 1;
		flex-direction: column;
		min-width: 0;
		overflow-wrap: anywhere;
	}
	form {
		display: flex;
		align-items: flex-end;
		gap: var(--space-3);
	}
	form :global(.field) {
		flex: 1;
	}
	.confirm {
		display: flex;
		flex-direction: column;
		gap: var(--space-4);
	}
	.confirm:focus {
		outline: none;
	}
	.actions {
		display: flex;
		justify-content: flex-end;
		gap: var(--space-3);
	}
</style>
