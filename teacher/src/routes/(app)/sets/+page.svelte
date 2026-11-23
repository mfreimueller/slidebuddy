<script lang="ts">
	import { goto } from '$app/navigation';
	import { onMount } from 'svelte';
	import { api, ApiError } from '#lib/api.js';
	import Badge from '#lib/components/Badge.svelte';
	import Button from '#lib/components/Button.svelte';
	import Dialog from '#lib/components/Dialog.svelte';
	import PageHeader from '#lib/components/PageHeader.svelte';
	import TextField from '#lib/components/TextField.svelte';
	import type { NameMode, SetSummary } from '#lib/types.js';

	let sets = $state<SetSummary[]>([]);
	let loading = $state(true);
	let loadError = $state<string | null>(null);

	let createOpen = $state(false);
	let newTitle = $state('');
	let newMode = $state<NameMode>('named');
	let createError = $state<string | null>(null);
	let creating = $state(false);

	let deleteTarget = $state<SetSummary | null>(null);
	let deleting = $state(false);

	onMount(load);

	async function load() {
		loading = true;
		loadError = null;
		try {
			const res = await api<{ sets: SetSummary[] }>('/teacher/sets');
			sets = res.sets;
		} catch (err) {
			loadError = err instanceof ApiError ? err.message : 'Something went wrong.';
		} finally {
			loading = false;
		}
	}

	function openCreate() {
		newTitle = '';
		newMode = 'named';
		createError = null;
		createOpen = true;
	}

	async function create(e: SubmitEvent) {
		e.preventDefault();
		createError = null;
		creating = true;
		try {
			const res = await api<{ set: SetSummary }>('/teacher/sets', {
				method: 'POST',
				body: { title: newTitle, nameMode: newMode }
			});
			createOpen = false;
			await goto(`/sets/${res.set.id}`);
		} catch (err) {
			createError = err instanceof ApiError ? err.message : 'Something went wrong.';
		} finally {
			creating = false;
		}
	}

	async function confirmDelete() {
		if (!deleteTarget) return;
		deleting = true;
		try {
			await api(`/teacher/sets/${deleteTarget.id}`, { method: 'DELETE' });
			deleteTarget = null;
			await load();
		} catch (err) {
			loadError = err instanceof ApiError ? err.message : 'Something went wrong.';
			deleteTarget = null;
		} finally {
			deleting = false;
		}
	}

	function formatDate(iso: string): string {
		return new Date(iso).toLocaleDateString(undefined, { year: 'numeric', month: 'short', day: 'numeric' });
	}
</script>

<svelte:head><title>Exercise sets · SlideBuddy</title></svelte:head>

<PageHeader title="Exercise sets" subtitle="Reusable templates for your presentations: exercises plus name/anonymous setting.">
	{#snippet actions()}
		<Button onclick={openCreate}>New set</Button>
	{/snippet}
</PageHeader>

{#if loading}
	<p class="status" role="status">Loading…</p>
{:else if loadError}
	<p class="status error" role="alert">{loadError}</p>
{:else if sets.length === 0}
	<div class="empty">
		<p>No exercise sets yet.</p>
		<p class="muted">Create a set, then import exercises as JSON.</p>
		<div><Button onclick={openCreate}>Create your first set</Button></div>
	</div>
{:else}
	<ul class="list">
		{#each sets as s (s.id)}
			<li>
				<a class="row" href="/sets/{s.id}">
					<div class="main">
						<strong>{s.title}</strong>
						<span class="meta">
							{s.exerciseCount} exercise{s.exerciseCount === 1 ? '' : 's'} · updated {formatDate(s.updatedAt)}
						</span>
					</div>
					<Badge tone={s.nameMode === 'named' ? 'primary' : 'neutral'}>
						{s.nameMode === 'named' ? 'Names' : 'Anonymous'}
					</Badge>
				</a>
				<button class="delete" aria-label="Delete {s.title}" onclick={() => (deleteTarget = s)}>✕</button>
			</li>
		{/each}
	</ul>
{/if}

<Dialog bind:open={createOpen} title="New exercise set">
	<form onsubmit={create} novalidate>
		<TextField label="Title" bind:value={newTitle} placeholder="e.g. Loops 101" error={createError} required />
		<fieldset>
			<legend>Student names</legend>
			<label>
				<input type="radio" name="mode" value="named" bind:group={newMode} />
				<span><strong>Named</strong> — students enter their name (for your Mitarbeit notes)</span>
			</label>
			<label>
				<input type="radio" name="mode" value="anonymous" bind:group={newMode} />
				<span><strong>Anonymous</strong> — students appear as “Student 1”, “Student 2”, …</span>
			</label>
		</fieldset>
		<div class="dialog-actions">
			<Button variant="secondary" onclick={() => (createOpen = false)}>Cancel</Button>
			<Button type="submit" loading={creating} disabled={newTitle.trim() === ''}>Create</Button>
		</div>
	</form>
</Dialog>

<Dialog open={deleteTarget !== null} title="Delete exercise set?">
	<p>
		“{deleteTarget?.title}” and its {deleteTarget?.exerciseCount} exercise{deleteTarget?.exerciseCount === 1 ? '' : 's'} will be
		deleted. This cannot be undone.
	</p>
	<div class="dialog-actions">
		<Button variant="secondary" onclick={() => (deleteTarget = null)}>Cancel</Button>
		<Button variant="danger" loading={deleting} onclick={confirmDelete}>Delete</Button>
	</div>
</Dialog>

<style>
	.status {
		color: var(--text-muted);
	}
	.status.error {
		color: var(--danger);
	}
	.empty {
		display: flex;
		flex-direction: column;
		align-items: center;
		gap: 8px;
		padding: 48px 32px;
		border: 1px dashed var(--border-strong);
		border-radius: var(--radius-lg);
		background: var(--surface);
		text-align: center;
	}
	.empty div {
		margin-top: 12px;
	}
	.muted {
		color: var(--text-muted);
		font-size: 13px;
	}
	.list {
		display: flex;
		flex-direction: column;
		gap: 8px;
		margin: 0;
		padding: 0;
		list-style: none;
	}
	li {
		display: flex;
		align-items: center;
		gap: 8px;
		padding: 4px 12px 4px 0;
		border: 1px solid var(--border);
		border-radius: var(--radius-lg);
		background: var(--surface);
	}
	li:hover {
		border-color: var(--border-strong);
	}
	.row {
		display: flex;
		flex: 1;
		align-items: center;
		justify-content: space-between;
		gap: 16px;
		padding: 14px 16px;
		color: inherit;
		text-decoration: none;
	}
	.main {
		display: flex;
		flex-direction: column;
		gap: 2px;
	}
	.meta {
		color: var(--text-muted);
		font-size: 13px;
	}
	.delete {
		padding: 6px 10px;
		border: 0;
		border-radius: var(--radius);
		background: none;
		color: var(--text-muted);
		cursor: pointer;
	}
	.delete:hover {
		background: var(--danger-soft);
		color: var(--danger);
	}
	form {
		display: flex;
		flex-direction: column;
		gap: 16px;
	}
	fieldset {
		display: flex;
		flex-direction: column;
		gap: 10px;
		margin: 0;
		padding: 12px 14px;
		border: 1px solid var(--border);
		border-radius: var(--radius);
	}
	legend {
		padding: 0 6px;
		font-size: 13px;
		font-weight: 500;
	}
	fieldset label {
		display: flex;
		align-items: flex-start;
		gap: 10px;
		font-size: 13px;
		color: var(--text-muted);
	}
	fieldset input {
		margin-top: 3px;
	}
	.dialog-actions {
		display: flex;
		justify-content: flex-end;
		gap: 10px;
	}
</style>
