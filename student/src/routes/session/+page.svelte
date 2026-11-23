<script lang="ts">
	import { goto } from '$app/navigation';
	import { resolve } from '$app/paths';
	import { onMount } from 'svelte';
	import { api, ApiError } from '#lib/api.js';
	import Button from '#lib/components/Button.svelte';
	import Logo from '#lib/components/Logo.svelte';
	import McTask from '#lib/components/McTask.svelte';
	import ParsonsTask from '#lib/components/ParsonsTask.svelte';
	import TextTask from '#lib/components/TextTask.svelte';
	import { session } from '#lib/session.svelte.js';
	import type { AnswerPayload, RoomState } from '#lib/types.js';

	const POLL_MS = 2000;

	let room = $state<RoomState | null>(null);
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
			room = await api<RoomState>(`/student/sessions/${session.code}/state`, { auth: true });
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

	async function submitAnswer(payload: AnswerPayload) {
		if (!room?.exercise) return;
		await api(`/student/sessions/${session.code}/answer`, {
			method: 'POST',
			body: { exerciseId: room.exercise.id, payload },
			auth: true
		});
		// Refresh immediately so "answer received" shows without waiting for the poll.
		await tick();
	}

	async function leave() {
		session.clear();
		await goto(resolve('/'));
	}

	function verdict(score: number | undefined, correct: boolean | undefined): string {
		if (correct) return 'Correct!';
		if (score !== undefined && score > 0) return `Partially correct — ${Math.round(score * 100)}%`;
		return 'Not quite.';
	}
</script>

<svelte:head><title>Session · SlideBuddy</title></svelte:head>

<main>
	<div class="card" class:wide={room?.exercise?.phase === 'active'}>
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
		{:else if room?.exercise && room.exercise.phase === 'active'}
			<div class="head">
				<h1>{room.exercise.title}</h1>
			</div>
			{#key room.exercise.id}
				{#if room.exercise.type === 'mc'}
					<McTask
						question={room.exercise.question}
						options={room.exercise.options}
						answered={room.answer !== null}
						onsubmit={(choice) => submitAnswer({ type: 'mc', choice })}
					/>
				{:else if room.exercise.type === 'text'}
					<TextTask
						prompt={room.exercise.prompt}
						answered={room.answer !== null}
						onsubmit={(answer) => submitAnswer({ type: 'text', answer })}
					/>
				{:else}
					<ParsonsTask
						description={room.exercise.description}
						lines={room.exercise.lines}
						answered={room.answer !== null}
						onsubmit={(order) => submitAnswer({ type: 'parsons', order })}
					/>
				{/if}
			{/key}
		{:else if room?.exercise && room.exercise.phase === 'closed'}
			{#if room.answer}
				<div class="icon" class:done={room.answer.correct} class:warn={!room.answer.correct} aria-hidden="true">
					{room.answer.correct ? '✓' : '✗'}
				</div>
				<div class="head">
					<h1>{verdict(room.answer.score, room.answer.correct)}</h1>
					<p>Your teacher closed “{room.exercise.title}”. Look up — let’s talk about it together.</p>
				</div>
			{:else}
				<div class="icon warn" aria-hidden="true">–</div>
				<div class="head">
					<h1>No answer from you</h1>
					<p>Your teacher closed “{room.exercise.title}”. Look up — let’s talk about it together.</p>
				</div>
			{/if}
			<p class="waiting" role="status">Waiting for the next task…</p>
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
			<Button variant="ghost" block onclick={leave}>Not you? Leave</Button>
		{/if}
		{#if offline && screen === 'waiting'}
			<p class="offline" role="status">No connection right now — trying again…</p>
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
	.card.wide {
		max-width: 480px;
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
	.waiting {
		color: var(--text-muted);
		font-size: 13px;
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
