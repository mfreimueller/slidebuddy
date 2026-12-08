<script lang="ts">
	import { tick } from 'svelte';
	import { api } from '#lib/api.js';
	import { auth } from '#lib/auth.svelte.js';
	import { deckActions, transferCandidates } from '#lib/deckAccess.js';
	import { errorText, t } from '#lib/i18n/index.svelte.js';
	import { copyText } from '#lib/codes.js';
	import type { DeckMember, DeckPublicResponse, DeckSummary } from '#lib/types.js';
	import Badge from '../Badge.svelte';
	import Button from '../Button.svelte';
	import Dialog from '../Dialog.svelte';
	import TextField from '../TextField.svelte';

	interface Props {
		open: boolean;
		deck: Pick<DeckSummary, 'slug' | 'title' | 'access' | 'public' | 'publicUrl'> | null;
		/** Called after something changed that the deck list shows (transfer, leaving, public on/off, new link). */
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
	let confirm = $state<{ kind: 'transfer'; member: DeckMember } | { kind: 'leave' } | { kind: 'rotate' } | null>(null);
	/** The public link as the server last said (starts from the deck list row). */
	let pub = $state<DeckPublicResponse>({ public: false, url: null });
	let copyNote = $state<string | null>(null);
	let confirmEl = $state<HTMLElement>();

	const actions = $derived(deckActions(deck?.access ?? 'use', pub.public));
	const myId = $derived(auth.teacher?.id ?? null);
	const candidates = $derived(transferCandidates(members));
	const deckBase = $derived(deck ? `/teacher/decks/${encodeURIComponent(deck.slug)}` : '');
	const base = $derived(`${deckBase}/members`);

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
		copyNote = null;
		pub = { public: deck.public, url: deck.publicUrl };
		// Course-only users get no member list (and the server would refuse it).
		if (deckActions(deck.access).viewMembers) void load();
		else loaded = true;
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

	async function setPublic(on: boolean) {
		busy = 'public';
		error = null;
		try {
			pub = await api<DeckPublicResponse>(`${deckBase}/public`, { method: 'PUT', body: { public: on } });
			copyNote = null;
			ondone();
		} catch (err) {
			error = errorText(err, t.decks.publicLink.setFailed);
		} finally {
			busy = null;
		}
	}

	async function rotate() {
		busy = 'confirm';
		error = null;
		try {
			pub = await api<DeckPublicResponse>(`${deckBase}/public/rotate`, { method: 'POST' });
			copyNote = null;
			confirm = null;
			ondone();
		} catch (err) {
			error = errorText(err, t.decks.publicLink.rotateFailed);
		} finally {
			busy = null;
		}
	}

	async function copyLink() {
		if (!pub.url) return;
		copyNote = (await copyText(pub.url)) ? t.decks.publicLink.copied : t.decks.publicLink.copyBlocked;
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
			{:else if confirm.kind === 'rotate'}
				<h3 class="t-label-l">{t.decks.publicLink.rotateTitle}</h3>
				<p class="t-body-m">{t.decks.publicLink.rotateText}</p>
			{:else}
				<h3 class="t-label-l">{t.decks.members.leaveTitle}</h3>
				<p class="t-body-m">{t.decks.members.leaveText}</p>
			{/if}
			{#if error}<p class="t-body-s error" role="alert">{error}</p>{/if}
			<div class="actions">
				<Button variant="secondary" onclick={() => (confirm = null)}>{t.decks.members.back}</Button>
				<Button variant="danger" loading={busy === 'confirm'} onclick={confirm.kind === 'transfer' ? transfer : confirm.kind === 'rotate' ? rotate : leave}>
					{confirm.kind === 'transfer'
						? t.decks.members.transferConfirm
						: confirm.kind === 'rotate'
							? t.decks.publicLink.rotateConfirm
							: t.decks.members.leaveConfirm}
				</Button>
			</div>
		</div>
	{:else}
		<section class="share" aria-labelledby="share-public">
			<h3 class="t-label-l" id="share-public">{t.decks.publicLink.heading}</h3>
			{#if actions.managePublic}
				<label class="switch">
					<input type="checkbox" role="switch" checked={pub.public} disabled={busy === 'public'} onchange={(e) => setPublic(e.currentTarget.checked)} />
					<span class="t-label-m">{t.decks.publicLink.toggle}</span>
				</label>
				<p class="t-body-s muted">{t.decks.publicLink.explanation}</p>
			{:else}
				<p class="t-body-m muted">{pub.public ? t.decks.publicLink.statusPublic : t.decks.publicLink.statusPrivate}</p>
			{/if}
			{#if pub.public && pub.url}
				<div class="linkrow">
					<label class="sr" for="public-link">{t.decks.publicLink.linkLabel}</label>
					<input id="public-link" class="link" readonly value={pub.url} onfocus={(e) => e.currentTarget.select()} />
					<Button variant="secondary" onclick={copyLink}>{t.decks.publicLink.copy}</Button>
				</div>
				<p class="t-body-s muted" role="status" aria-live="polite">{copyNote ?? ''}</p>
				{#if actions.managePublic}
					<div><Button variant="ghost" onclick={() => ask({ kind: 'rotate' })}>{t.decks.publicLink.rotate}</Button></div>
				{/if}
			{/if}
		</section>

		{#if actions.viewMembers}
		<h3 class="t-label-l">{t.decks.members.membersHeading}</h3>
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
	.share {
		display: flex;
		flex-direction: column;
		gap: var(--space-3);
		padding-bottom: var(--space-4);
		border-bottom: var(--border-width-thin) solid var(--color-border-default);
	}
	.switch {
		display: inline-flex;
		align-items: center;
		gap: var(--space-3);
		cursor: pointer;
	}
	.switch input {
		width: 18px;
		height: 18px;
	}
	.linkrow {
		display: flex;
		align-items: center;
		gap: var(--space-3);
	}
	.link {
		flex: 1;
		min-width: 0;
		height: 40px;
		padding: 0 var(--space-3);
		border: var(--border-width-thin) solid var(--color-border-default);
		border-radius: var(--radius-md);
		background: var(--color-bg-subtle);
		font: 400 14px/20px var(--font-mono, monospace);
		color: inherit;
	}
	.sr {
		position: absolute;
		width: 1px;
		height: 1px;
		overflow: hidden;
		clip-path: inset(50%);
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
