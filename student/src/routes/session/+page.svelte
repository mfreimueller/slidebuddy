<script lang="ts">
	import { goto } from '$app/navigation';
	import { resolve } from '$app/paths';
	import { onMount } from 'svelte';
	import { api, ApiError } from '#lib/api.js';
	import Button from '#lib/components/Button.svelte';
	import Logo from '#lib/components/Logo.svelte';
	import { session } from '#lib/session.svelte.js';

	const POLL_MS = 2000;

	interface State {
		session: { title: string; status: 'lobby' | 'running' | 'ended'; nameMode: string; joinLocked: boolean };
		participant: { label: string };
		exercise: null; // Phase 4: the active exercise (public payload) arrives here.
	}

	let room = $state<State | null>(null);
	let screen = $state<'waiting' | 'ended' | 'kicked'>('waiting');
	let offline = $state(false);

	let destroyed = false;
	let timer: ReturnType<typeof setTimeout> | undefined;

	onMount(() => {
		if (!session.token || !session.code) {
			void goto(resolve('/'));
			return;
		}
		void tick();
		return () => {
			destroyed = true;
			clearTimeout(timer);
		};
	});

	async function tick() {
		try {
			// The poll doubles as the presence heartbeat on the server.
			room = await api<State>(`/student/sessions/${session.code}/state`, { auth: true });
			offline = false;
			if (room.session.status === 'ended') {
				screen = 'ended';
				return; // Stop polling; nothing will change anymore.
			}
		} catch (err) {
			if (err instanceof ApiError && err.code === 'KICKED') {
				screen = 'kicked';
				return;
			}
			if (err instanceof ApiError && err.code === 'CODE_NOT_FOUND') {
				session.clear();
				await goto(resolve('/'));
				return;
			}
			if (err instanceof ApiError && err.status === 0) {
				// Wi-Fi hiccup: keep trying, the token survives.
				offline = true;
			}
			// 401 is handled by api(): session cleared and back to the join page.
		}
		if (!destroyed) timer = setTimeout(tick, POLL_MS);
	}

	async function leave() {
		session.clear();
		await goto(resolve('/'));
	}
</script>

<svelte:head><title>Session · SlideBuddy</title></svelte:head>

<main>
	<div class="card">
		<Logo />
		{#if screen === 'kicked'}
			<div class="icon warn" aria-hidden="true">✕</div>
			<div class="head">
				<h1>You were removed</h1>
				<p>The teacher removed you from this session. Talk to them if you think this is a mistake.</p>
			</div>
			<Button block onclick={leave}>Back to the start</Button>
		{:else if screen === 'ended'}
			<div class="icon done" aria-hidden="true">✓</div>
			<div class="head">
				<h1>Session ended</h1>
				<p>{room?.session.title ?? 'The session'} is over. Thanks for joining!</p>
			</div>
			<Button block onclick={leave}>Back to the start</Button>
		{:else}
			<div class="icon pulse" aria-hidden="true">⏳</div>
			<div class="head">
				<h1>You’re in{room ? `, ${room.participant.label}` : ''}!</h1>
				<p>
					{#if room?.session.status === 'running'}
						Waiting for the next task… keep this page open.
					{:else}
						Waiting for the teacher to start… keep this page open.
					{/if}
				</p>
			</div>
			{#if offline}
				<p class="offline" role="status">No connection right now — trying again…</p>
			{/if}
			<Button variant="ghost" block onclick={leave}>Not you? Leave</Button>
		{/if}
	</div>
</main>

<style>
	main {
		display: grid;
		place-items: center;
		min-height: 100vh;
		padding: 24px 16px;
	}
	.card {
		display: flex;
		flex-direction: column;
		gap: 24px;
		width: 100%;
		max-width: 360px;
	}
	.head {
		display: flex;
		flex-direction: column;
		gap: 6px;
	}
	h1 {
		font-size: 26px;
		font-weight: 700;
	}
	.head p {
		color: var(--text-muted);
		font-size: 15px;
	}
	.icon {
		display: grid;
		place-items: center;
		width: 56px;
		height: 56px;
		border-radius: 50%;
		font-size: 26px;
	}
	.pulse {
		background: var(--primary-soft);
		color: var(--primary);
		animation: pulse 2s ease-in-out infinite;
	}
	.warn {
		background: var(--warn-soft);
		color: var(--warn);
	}
	.done {
		background: var(--success-soft);
		color: var(--success);
	}
	.offline {
		padding: 12px 14px;
		border-radius: var(--radius);
		background: var(--warn-soft);
		color: var(--warn);
		font-size: 13px;
	}
	@keyframes pulse {
		0%,
		100% {
			opacity: 1;
		}
		50% {
			opacity: 0.5;
		}
	}
</style>
