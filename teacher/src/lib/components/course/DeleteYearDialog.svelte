<script lang="ts">
	import { api, ApiError } from '#lib/api.js';
	import { plural } from '#lib/courses.js';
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
			error = e instanceof ApiError ? e.message : 'Could not delete the school year.';
		} finally {
			busy = false;
		}
	}
</script>

<Dialog bind:open title="Delete school year {yearId}?" width={520}>
	<p class="t-body-s">
		This permanently deletes everything SlideBuddy stored for {plural(courseNames.length, 'course')} ({courseNames.join(', ')}): the
		course code, deck assignments, revoked students, presentations with attendance and answers, and sign-ins used only for this year.
		Students lose access immediately.
	</p>
	<p class="warn t-body-s">
		<Badge tone="incorrect">Cannot be undone</Badge>
		<span class="muted">Export participation first if you still need it.</span>
	</p>
	<TextField label="Type {yearId} to confirm" bind:value={typed} {error} />
	<p class="t-body-s muted">
		Afterwards, remove the roster files of this year from ROSTER_DIR. SlideBuddy ignores them from now on.
	</p>
	<div class="dialog-actions">
		<Button variant="ghost" onclick={() => (open = false)}>Cancel</Button>
		<Button variant="danger" disabled={!matches} loading={busy} onclick={remove}>Delete year</Button>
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
