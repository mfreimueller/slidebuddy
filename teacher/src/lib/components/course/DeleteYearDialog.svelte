<script lang="ts">
	import { api } from '#lib/api.js';
	import { errorText, t } from '#lib/i18n/index.svelte.js';
	import type { DeleteYearResponse } from '#lib/types.js';
	import Badge from '../Badge.svelte';
	import Button from '../Button.svelte';
	import Dialog from '../Dialog.svelte';
	import TextField from '../TextField.svelte';

	interface Props {
		open: boolean;
		yearId: string;
		courseNames: string[];
		ondeleted: (res: DeleteYearResponse) => void | Promise<void>;
	}
	let { open = $bindable(), yearId, courseNames, ondeleted }: Props = $props();

	let typed = $state('');
	let busy = $state(false);
	let error = $state<string | null>(null);

	$effect(() => {
		if (open) {
			typed = '';
			error = null;
		}
	});

	const matches = $derived(typed.trim() === yearId);

	async function remove() {
		busy = true;
		error = null;
		try {
			const res = await api<DeleteYearResponse>('/courses/years/delete', {
				method: 'POST',
				body: { yearId, confirm: typed.trim() }
			});
			open = false;
			await ondeleted(res);
		} catch (e) {
			error = errorText(e, t.deleteYear.failed);
		} finally {
			busy = false;
		}
	}
</script>

<Dialog bind:open title={t.deleteYear.title(yearId)} width={520}>
	<p class="t-body-s">{t.deleteYear.text(t.common.courses(courseNames.length), courseNames.join(', '))}</p>
	<p class="warn t-body-s">
		<Badge tone="incorrect">{t.deleteYear.cannotUndo}</Badge>
		<span class="muted">{t.deleteYear.exportFirst}</span>
	</p>
	<TextField label={t.deleteYear.typeToConfirm(yearId)} bind:value={typed} {error} />
	<p class="t-body-s muted">{t.deleteYear.afterwards}</p>
	<div class="dialog-actions">
		<Button variant="ghost" onclick={() => (open = false)}>{t.common.cancel}</Button>
		<Button variant="danger" disabled={!matches} loading={busy} onclick={remove}>{t.deleteYear.confirm}</Button>
	</div>
</Dialog>

<style>
	.muted {
		color: var(--color-text-muted);
	}
	.warn {
		display: flex;
		align-items: center;
		flex-wrap: wrap;
		gap: var(--space-3);
		margin: 0;
	}
	.dialog-actions {
		display: flex;
		justify-content: flex-end;
		gap: var(--space-3);
	}
</style>
