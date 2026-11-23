<script lang="ts">
	import { page } from '$app/state';
	import { onMount } from 'svelte';
	import QRCode from 'qrcode';
	import { api, ApiError } from '#lib/api.js';
	import Badge from '#lib/components/Badge.svelte';
	import Button from '#lib/components/Button.svelte';
	import PageHeader from '#lib/components/PageHeader.svelte';
	import Section from '#lib/components/Section.svelte';
	import { formatCode, type ParticipantView, type Session } from '#lib/types.js';

	const STUDENT_URL = import.meta.env.VITE_STUDENT_URL ?? 'http://localhost:5173';
	const POLL_MS = 2000;

	let session = $state<Session | null>(null);
	let participants = $state<ParticipantView[]>([]);
	let loading = $state(true);
	let loadError = $state<string | null>(null);
	let actionError = $state<string | null>(null);
	let busy = $state(false);
	let qrDataUrl = $state<string | null>(null);

	let destroyed = false;
	let timer: ReturnType<typeof setTimeout> | undefined;

	const sessionId = $derived(page.params.id ?? '');
	const joinUrl = $derived(session ? `${STUDENT_URL}/?code=${session.code}` : '');
	const onlineCount = $derived(participants.filter((p) => p.online).length);
	const activeCount = $derived(participants.filter((p) => !p.kicked).length);

	$effect(() => {
		if (!joinUrl) return;
		QRCode.toDataURL(joinUrl, { width: 220, margin: 1 })
			.then((url) => (qrDataUrl = url))
			.catch(() => (qrDataUrl = null));
	});

	onMount(() => {
		void tick();
		return () => {
			destroyed = true;
			clearTimeout(timer);
		};
	});

	async function tick() {
		await load();
		// Keep polling while the session is live; stop once it has ended.
		if (!destroyed && session && session.status !== 'ended') {
			timer = setTimeout(tick, POLL_MS);
		}
	}

	async function load() {
		if (!sessionId) return;
		try {
			const res = await api<{ session: Session; participants: ParticipantView[] }>(`/teacher/sessions/${sessionId}`);
			session = res.session;
			participants = res.participants;
			loadError = null;
		} catch (err) {
			loadError = err instanceof ApiError ? err.message : 'Something went wrong.';
		} finally {
			loading = false;
		}
	}

	async function act(fn: () => Promise<unknown>) {
		busy = true;
		actionError = null;
		try {
			await fn();
			await load();
		} catch (err) {
			actionError = err instanceof ApiError ? err.message : 'Something went wrong.';
		} finally {
			busy = false;
		}
	}

	const start = () => act(() => api(`/teacher/sessions/${sessionId}/start`, { method: 'POST', body: {} }));
	const end = () => act(() => api(`/teacher/sessions/${sessionId}/end`, { method: 'POST', body: {} }));
	const toggleLock = () =>
		act(() => api(`/teacher/sessions/${sessionId}/lock`, { method: 'POST', body: { locked: !session?.joinLocked } }));
	const kick = (p: ParticipantView) =>
		act(() => api(`/teacher/sessions/${sessionId}/participants/${p.id}/kick`, { method: 'POST', body: {} }));
</script>

<svelte:head><title>{session ? `${session.title} · Session · SlideBuddy` : 'Session · SlideBuddy'}</title></svelte:head>

{#if loading}
	<p class="status" role="status">Loading…</p>
{:else if loadError && !session}
	<p class="status error" role="alert">{loadError}</p>
{:else if session}
	<PageHeader
		title={session.title}
		crumbs={[{ label: 'Sessions', href: '/sessions' }, { label: formatCode(session.code) }]}
	>
		{#snippet actions()}
			{#if session?.status === 'lobby'}
				<Button loading={busy} onclick={start}>Start session</Button>
			{:else if session?.status === 'running'}
				<Button variant="danger" loading={busy} onclick={end}>End session</Button>
			{/if}
		{/snippet}
	</PageHeader>

	{#if actionError}
		<p class="status error" role="alert">{actionError}</p>
	{/if}

	<div class="grid">
		<Section title="Join">
			<div class="join">
				{#if qrDataUrl}
					<img src={qrDataUrl} alt="QR code with the join link" width="220" height="220" />
				{/if}
				<div class="join-text">
					<Badge tone={session.status === 'lobby' ? 'warn' : session.status === 'running' ? 'success' : 'neutral'}>
						{session.status === 'lobby' ? 'Lobby' : session.status === 'running' ? 'Live' : 'Ended'}
					</Badge>
					<p class="code">{formatCode(session.code)}</p>
					<p class="url">{joinUrl}</p>
					<p class="hint">
						Students scan the code or open the link and enter
						<strong>{formatCode(session.code)}</strong>.
						{session.nameMode === 'named' ? 'They enter their names.' : 'They stay anonymous.'}
					</p>
					{#if session.status !== 'ended'}
						<Button variant="secondary" loading={busy} onclick={toggleLock}>
							{session.joinLocked ? 'Unlock joining' : 'Lock joining'}
						</Button>
						{#if session.joinLocked}
							<p class="hint">Joining is locked — nobody new can enter.</p>
						{/if}
					{/if}
				</div>
			</div>
		</Section>

		<Section title="Participants" subtitle="{onlineCount} online · {activeCount} joined">
			{#if participants.length === 0}
				<p class="hint">Nobody has joined yet. Share the code to get started.</p>
			{:else}
				<ul class="participants">
					{#each participants as p (p.id)}
						<li class:kicked={p.kicked}>
							<span class="dot" class:online={p.online} aria-label={p.online ? 'online' : 'offline'}></span>
							<span class="label">{p.label}</span>
							{#if p.kicked}
								<Badge tone="neutral">removed</Badge>
							{:else if session.status !== 'ended'}
								<button class="kick" disabled={busy} onclick={() => kick(p)}>Remove</button>
							{/if}
						</li>
					{/each}
				</ul>
			{/if}
		</Section>
	</div>

	{#if session.status === 'running'}
		<p class="next">Opening exercises and watching answers arrives in milestone 4.</p>
	{/if}
{/if}

<style>
	.status {
		color: var(--text-muted);
	}
	.status.error {
		color: var(--danger);
		margin-bottom: 16px;
	}
	.grid {
		display: grid;
		grid-template-columns: minmax(0, 1fr) minmax(0, 1fr);
		gap: 16px;
		align-items: start;
	}
	.join {
		display: flex;
		gap: 24px;
		align-items: flex-start;
	}
	img {
		border-radius: var(--radius);
		border: 1px solid var(--border);
	}
	.join-text {
		display: flex;
		flex-direction: column;
		align-items: flex-start;
		gap: 10px;
	}
	.code {
		font: 700 34px var(--font-mono);
		letter-spacing: 0.06em;
	}
	.url {
		color: var(--text-muted);
		font-size: 13px;
		word-break: break-all;
	}
	.hint {
		color: var(--text-muted);
		font-size: 13px;
	}
	.participants {
		display: flex;
		flex-direction: column;
		gap: 6px;
		margin: 0;
		padding: 0;
		list-style: none;
	}
	.participants li {
		display: flex;
		align-items: center;
		gap: 10px;
		padding: 8px 10px;
		border-radius: var(--radius);
		background: var(--surface-alt);
	}
	.participants li.kicked {
		opacity: 0.55;
	}
	.dot {
		width: 10px;
		height: 10px;
		border-radius: 50%;
		background: var(--border-strong);
		flex-shrink: 0;
	}
	.dot.online {
		background: var(--success);
	}
	.label {
		flex: 1;
		font-weight: 500;
	}
	.kick {
		padding: 4px 10px;
		border: 0;
		border-radius: var(--radius);
		background: none;
		color: var(--text-muted);
		font-size: 12px;
		cursor: pointer;
	}
	.kick:hover:not(:disabled) {
		background: var(--danger-soft);
		color: var(--danger);
	}
	.next {
		margin-top: 16px;
		color: var(--text-muted);
		font-size: 13px;
	}
	@media (max-width: 1000px) {
		.grid {
			grid-template-columns: 1fr;
		}
		.join {
			flex-direction: column;
		}
	}
</style>
