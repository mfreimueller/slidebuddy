<script lang="ts">
	import { onMount } from 'svelte';
	import { api, ApiError } from '#lib/api.js';
	import Badge from '#lib/components/Badge.svelte';
	import PageHeader from '#lib/components/PageHeader.svelte';
	import { formatCode, type SessionSummary } from '#lib/types.js';

	let sessions = $state<SessionSummary[]>([]);
	let loading = $state(true);
	let loadError = $state<string | null>(null);

	onMount(async () => {
		try {
			const res = await api<{ sessions: SessionSummary[] }>('/teacher/sessions');
			sessions = res.sessions;
		} catch (err) {
			loadError = err instanceof ApiError ? err.message : 'Something went wrong.';
		} finally {
			loading = false;
		}
	});

	function statusTone(s: SessionSummary['status']): 'warn' | 'success' | 'neutral' {
		return s === 'lobby' ? 'warn' : s === 'running' ? 'success' : 'neutral';
	}
	function statusLabel(s: SessionSummary['status']): string {
		return s === 'lobby' ? 'Lobby' : s === 'running' ? 'Live' : 'Ended';
	}
	function formatDate(iso: string): string {
		return new Date(iso).toLocaleString(undefined, { month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit' });
	}
</script>

<svelte:head><title>Sessions · SlideBuddy</title></svelte:head>

<PageHeader title="Sessions" subtitle="One session per presentation. Start them from an exercise set." />

{#if loading}
	<p class="status" role="status">Loading…</p>
{:else if loadError}
	<p class="status error" role="alert">{loadError}</p>
{:else if sessions.length === 0}
	<div class="empty">
		<p>No sessions yet.</p>
		<p class="muted">Open an exercise set and choose “Start session”.</p>
	</div>
{:else}
	<ul class="list">
		{#each sessions as s (s.id)}
			<li>
				<a class="row" href="/sessions/{s.id}">
					<div class="main">
						<strong>{s.title}</strong>
						<span class="meta">
							<span class="code">{formatCode(s.code)}</span> · {s.participantCount} joined · {formatDate(s.createdAt)}
						</span>
					</div>
					<Badge tone={statusTone(s.status)}>{statusLabel(s.status)}</Badge>
				</a>
			</li>
		{/each}
	</ul>
{/if}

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
	.row {
		display: flex;
		align-items: center;
		justify-content: space-between;
		gap: 16px;
		padding: 14px 16px;
		border: 1px solid var(--border);
		border-radius: var(--radius-lg);
		background: var(--surface);
		color: inherit;
		text-decoration: none;
	}
	.row:hover {
		border-color: var(--border-strong);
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
	.code {
		font-family: var(--font-mono);
	}
</style>
