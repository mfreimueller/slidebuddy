<script lang="ts">
	import { page } from '$app/state';
	import { onMount } from 'svelte';
	import QRCode from 'qrcode';
	import { api, ApiError } from '#lib/api.js';
	import Badge from '#lib/components/Badge.svelte';
	import Button from '#lib/components/Button.svelte';
	import PageHeader from '#lib/components/PageHeader.svelte';
	import Section from '#lib/components/Section.svelte';
	import {
		TYPE_LABEL,
		formatCode,
		type CurrentExercise,
		type Dashboard,
		type ExerciseState,
		type ParticipantView,
		type Session
	} from '#lib/types.js';

	const STUDENT_URL = import.meta.env.VITE_STUDENT_URL ?? 'http://localhost:5173';
	const POLL_MS = 2000;

	let session = $state<Session | null>(null);
	let participants = $state<ParticipantView[]>([]);
	let exercises = $state<ExerciseState[]>([]);
	let current = $state<CurrentExercise | null>(null);
	let loading = $state(true);
	let loadError = $state<string | null>(null);
	let actionError = $state<string | null>(null);
	let busy = $state(false);
	let qrDataUrl = $state<string | null>(null);
	let showStudents = $state(false);

	let destroyed = false;
	let timer: ReturnType<typeof setTimeout> | undefined;

	const sessionId = $derived(page.params.id ?? '');
	const joinUrl = $derived(session ? `${STUDENT_URL}/?code=${session.code}` : '');
	const onlineCount = $derived(participants.filter((p) => p.online).length);
	const activeCount = $derived(participants.filter((p) => !p.kicked).length);
	const canOpen = $derived(session?.status === 'running' && current?.phase !== 'active');
	const maxOptionCount = $derived(
		current?.distribution?.kind === 'mc' ? Math.max(1, ...current.distribution.options.map((o) => o.count)) : 1
	);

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
			const res = await api<Dashboard>(`/teacher/sessions/${sessionId}`);
			session = res.session;
			participants = res.participants;
			exercises = res.exercises;
			current = res.current;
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
	const openExercise = (e: ExerciseState) =>
		act(() => api(`/teacher/sessions/${sessionId}/open`, { method: 'POST', body: { exerciseId: e.id } }));
	const closeExercise = () => act(() => api(`/teacher/sessions/${sessionId}/close`, { method: 'POST', body: {} }));

	/** One-line summary of a student's answer for the internal view. */
	function answerSummary(c: CurrentExercise, payload: CurrentExercise['perStudent'][number]['payload']): string {
		if (payload.type === 'mc') {
			const ex = session?.exercises.find((e) => e.id === c.exerciseId);
			const text = ex && ex.type === 'mc' ? ex.options[payload.choice] : undefined;
			return text ?? `Option ${payload.choice + 1}`;
		}
		if (payload.type === 'text') return payload.answer;
		return `${payload.order.length} lines placed`;
	}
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

	<div class="stack">
		<Section title="Exercises" subtitle={session.status === 'lobby' ? 'Start the session to open exercises.' : 'Open one at a time; close it to reveal the results.'}>
			<ol class="exercises">
				{#each exercises as e, i (e.id)}
					<li class:active={e.state === 'active'}>
						<span class="pos" aria-hidden="true">{i + 1}</span>
						<div class="main">
							<div class="title-row">
								<strong>{e.title}</strong>
								<Badge tone={e.state === 'active' ? 'success' : e.state === 'closed' ? 'neutral' : 'primary'}>
									{e.state === 'active' ? 'Open' : e.state === 'closed' ? 'Closed' : TYPE_LABEL[e.type]}
								</Badge>
							</div>
							{#if e.state !== 'pending'}
								<span class="meta">{e.answeredCount} of {activeCount} answered</span>
							{/if}
						</div>
						{#if e.state === 'pending' && canOpen}
							<Button variant="secondary" loading={busy} onclick={() => openExercise(e)}>Open</Button>
						{:else if e.state === 'active'}
							<Button variant="danger" loading={busy} onclick={closeExercise}>Close</Button>
						{/if}
					</li>
				{/each}
			</ol>
		</Section>

		{#if current?.phase === 'active'}
			<Section title="Answers coming in" subtitle="Distribution stays hidden until you close the task.">
				<p class="big-count">{current.answeredCount} <span>/ {activeCount} answered</span></p>
			</Section>
		{:else if current?.phase === 'closed' && current.distribution}
			<Section title="Results: {current.title}" subtitle="{current.answeredCount} of {activeCount} answered — for the plenary.">
				{#if current.distribution.kind === 'mc'}
					<ul class="bars">
						{#each current.distribution.options as o}
							<li>
								<div class="bar-label">
									<span class:correct={o.correct}>{o.text}{o.correct ? ' ✓' : ''}</span>
									<strong>{o.count}</strong>
								</div>
								<div class="bar-track">
									<div class="bar" class:correct={o.correct} style:width="{(o.count / maxOptionCount) * 100}%"></div>
								</div>
							</li>
						{/each}
					</ul>
				{:else if current.distribution.kind === 'text'}
					<p class="summary">
						<strong class="correct">{current.distribution.correctCount} correct</strong> ·
						{current.distribution.wrongCount} wrong
					</p>
					<ul class="groups">
						{#each current.distribution.groups as g}
							<li>
								<code>{g.answer}</code>
								<span class="grow"></span>
								<Badge tone={g.correct ? 'success' : 'neutral'}>{g.count}×</Badge>
							</li>
						{/each}
					</ul>
				{:else}
					<p class="summary">
						<strong class="correct">{current.distribution.correctCount} fully correct</strong> ·
						average {Math.round(current.distribution.averageScore * 100)}%
					</p>
				{/if}

				<label class="toggle">
					<input type="checkbox" bind:checked={showStudents} />
					Show individual answers (internal — not for the projector)
				</label>
				{#if showStudents}
					<table>
						<thead>
							<tr><th>Student</th><th>Answer</th><th>Score</th></tr>
						</thead>
						<tbody>
							{#each current.perStudent as a (a.participantId)}
								<tr>
									<td>{a.label}</td>
									<td class="answer">{answerSummary(current, a.payload)}</td>
									<td class:correct={a.score >= 0.999}>{Math.round(a.score * 100)}%</td>
								</tr>
							{/each}
						</tbody>
					</table>
				{/if}
			</Section>
		{/if}
	</div>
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
	.stack {
		display: flex;
		flex-direction: column;
		gap: 16px;
		margin-top: 16px;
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
	.exercises {
		display: flex;
		flex-direction: column;
		gap: 8px;
		margin: 0;
		padding: 0;
		list-style: none;
	}
	.exercises li {
		display: flex;
		align-items: center;
		gap: 14px;
		padding: 12px 14px;
		border: 1px solid var(--border);
		border-radius: var(--radius);
	}
	.exercises li.active {
		border-color: var(--success);
		background: var(--success-soft);
	}
	.pos {
		display: grid;
		place-items: center;
		width: 26px;
		height: 26px;
		border-radius: 50%;
		background: var(--surface-alt);
		color: var(--text-muted);
		font-size: 12px;
		font-weight: 600;
		flex-shrink: 0;
	}
	.main {
		display: flex;
		flex: 1;
		flex-direction: column;
		gap: 2px;
	}
	.title-row {
		display: flex;
		align-items: center;
		gap: 10px;
		flex-wrap: wrap;
	}
	.meta {
		color: var(--text-muted);
		font-size: 13px;
	}
	.big-count {
		font-size: 34px;
		font-weight: 700;
	}
	.big-count span {
		color: var(--text-muted);
		font-size: 16px;
		font-weight: 500;
	}
	.bars {
		display: flex;
		flex-direction: column;
		gap: 12px;
		margin: 0;
		padding: 0;
		list-style: none;
	}
	.bar-label {
		display: flex;
		justify-content: space-between;
		gap: 12px;
		margin-bottom: 4px;
		font-size: 14px;
	}
	.bar-track {
		height: 10px;
		border-radius: 100px;
		background: var(--surface-alt);
		overflow: hidden;
	}
	.bar {
		height: 100%;
		border-radius: 100px;
		background: var(--primary);
	}
	.bar.correct {
		background: var(--success);
	}
	.correct {
		color: var(--success);
	}
	.summary {
		font-size: 15px;
	}
	.groups {
		display: flex;
		flex-direction: column;
		gap: 6px;
		margin: 0;
		padding: 0;
		list-style: none;
	}
	.groups li {
		display: flex;
		align-items: center;
		gap: 10px;
		padding: 8px 10px;
		border-radius: var(--radius);
		background: var(--surface-alt);
	}
	.groups code {
		font-family: var(--font-mono);
		font-size: 13px;
	}
	.grow {
		flex: 1;
	}
	.toggle {
		display: flex;
		align-items: center;
		gap: 8px;
		color: var(--text-muted);
		font-size: 13px;
		cursor: pointer;
	}
	table {
		width: 100%;
		border-collapse: collapse;
		font-size: 13px;
	}
	th {
		text-align: left;
		color: var(--text-muted);
		font-weight: 500;
		padding: 6px 8px;
		border-bottom: 1px solid var(--border);
	}
	td {
		padding: 6px 8px;
		border-bottom: 1px solid var(--border);
	}
	td.answer {
		font-family: var(--font-mono);
		word-break: break-all;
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
