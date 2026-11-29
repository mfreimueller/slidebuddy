<script lang="ts">
	import { goto } from '$app/navigation';
	import { api } from '#lib/api.js';
	import { errorText, t } from '#lib/i18n/index.svelte.js';
	import type { DeckSummary } from '#lib/types.js';
	import Button from '../Button.svelte';
	import Dialog from '../Dialog.svelte';
	import TextField from '../TextField.svelte';

	interface Props {
		open: boolean;
		/** new: create a deck; rename / folder: change it (needs `deck`). */
		mode: 'new' | 'rename' | 'folder';
		deck?: DeckSummary | null;
		/** Default folder for a new deck (the active filter). */
		defaultFolder?: string;
		ondone: () => void;
	}
	let { open = $bindable(), mode, deck = null, defaultFolder = '', ondone }: Props = $props();

	let title = $state('');
	let folder = $state('');
	let busy = $state(false);
	let error = $state<string | null>(null);

	// Fresh values every time the dialog opens.
	$effect(() => {
		if (!open) return;
		title = mode === 'rename' ? (deck?.title ?? '') : '';
		folder = mode === 'folder' ? (deck?.folder ?? '') : defaultFolder;
		error = null;
	});

	const heading = $derived(mode === 'new' ? t.decks.newTitle : mode === 'rename' ? t.decks.renameTitle : t.decks.folderTitle);

	async function submit(e: SubmitEvent) {
		e.preventDefault();
		if (mode !== 'folder' && title.trim() === '') {
			error = t.decks.titleRequired;
			return;
		}
		busy = true;
		error = null;
		try {
			if (mode === 'new') {
				const created = await api<DeckSummary>('/teacher/decks', { method: 'POST', body: { title: title.trim(), folder: folder.trim() } });
				open = false;
				await goto(`/decks/${created.slug}/edit`);
				return;
			}
			const body = mode === 'rename' ? { title: title.trim() } : { folder: folder.trim() };
			await api(`/teacher/decks/${encodeURIComponent(deck!.slug)}`, { method: 'PATCH', body });
			open = false;
			ondone();
		} catch (err) {
			error = errorText(err, t.decks.actionFailed);
		} finally {
			busy = false;
		}
	}
</script>

<Dialog bind:open title={heading} width={480}>
	<form onsubmit={submit}>
		{#if mode !== 'folder'}
			<TextField label={t.decks.titleLabel} bind:value={title} required />
		{/if}
		{#if mode !== 'rename'}
			<TextField label={t.decks.folderLabel} hint={t.decks.folderHint} bind:value={folder} />
		{/if}
		{#if error}<p class="t-body-s error" role="alert">{error}</p>{/if}
		<div class="actions">
			<Button variant="secondary" onclick={() => (open = false)}>{t.common.cancel}</Button>
			<Button type="submit" loading={busy}>{mode === 'new' ? t.decks.create : t.decks.save}</Button>
		</div>
	</form>
</Dialog>

<style>
	form {
		display: flex;
		flex-direction: column;
		gap: var(--space-4);
	}
	.actions {
		display: flex;
		justify-content: flex-end;
		gap: var(--space-3);
	}
	.error {
		color: var(--color-text-danger);
	}
</style>
