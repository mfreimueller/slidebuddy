<script lang="ts">
	import { goto } from '$app/navigation';
	import { resolve } from '$app/paths';
	import { page } from '$app/state';
	import { onMount } from 'svelte';
	import { api, ApiError } from '#lib/api.js';
	import Button from '#lib/components/Button.svelte';
	import Logo from '#lib/components/Logo.svelte';
	import TextField from '#lib/components/TextField.svelte';
	import { session } from '#lib/session.svelte.js';

	interface Found {
		title: string;
		nameMode: 'named' | 'anonymous';
		status: string;
		joinLocked: boolean;
	}

	// The QR code links here with ?code=ABC123; manual visitors type the code.
	let code = $state((page.url.searchParams.get('code') ?? '').toUpperCase());
	let name = $state('');
	let step = $state<'code' | 'name'>('code');
	let found = $state<Found | null>(null);
	let error = $state<string | null>(null);
	let busy = $state(false);

	onMount(async () => {
		// Already joined? Resume the waiting room instead of joining twice.
		if (!session.token || !session.code) return;
		try {
			await api(`/student/sessions/${session.code}/state`, { auth: true });
			await goto(resolve('/session'));
		} catch {
			// api() clears the session on 401; other errors leave the join form usable.
			if (session.token) session.clear();
		}
	});

	function friendly(err: unknown): string {
		if (!(err instanceof ApiError)) return 'Something went wrong.';
		switch (err.code) {
			case 'CODE_NOT_FOUND':
				return 'We couldn’t find a session with this code. Check the spelling.';
			case 'SESSION_ENDED':
				return 'This session has ended.';
			case 'JOIN_LOCKED':
				return 'The teacher has locked this session. Ask them to let you in.';
			case 'VALIDATION':
				return 'Please enter your name (max 60 characters).';
			default:
				return err.message;
		}
	}

	async function lookup(e: SubmitEvent) {
		e.preventDefault();
		error = null;
		const cleaned = code.replace(/[\s-]+/g, '').toUpperCase();
		if (cleaned.length !== 6) {
			error = 'Codes have 6 letters or digits.';
			return;
		}
		code = cleaned;
		busy = true;
		try {
			const res = await api<Found>('/student/lookup', { method: 'POST', body: { code: cleaned } });
			found = res;
			if (res.joinLocked) {
				error = 'The teacher has locked this session. Ask them to let you in.';
				return;
			}
			if (res.nameMode === 'named') {
				step = 'name';
			} else {
				await doJoin();
			}
		} catch (err) {
			error = friendly(err);
		} finally {
			busy = false;
		}
	}

	async function submitName(e: SubmitEvent) {
		e.preventDefault();
		error = null;
		if (name.trim() === '') {
			error = 'Please enter your name.';
			return;
		}
		busy = true;
		try {
			await doJoin();
		} catch (err) {
			error = friendly(err);
		} finally {
			busy = false;
		}
	}

	async function doJoin() {
		const res = await api<{ token: string; label: string }>('/student/join', {
			method: 'POST',
			body: { code, ...(found?.nameMode === 'named' ? { name } : {}) }
		});
		session.set({ token: res.token, code, label: res.label });
		await goto(resolve('/session'));
	}
</script>

<svelte:head><title>Join · SlideBuddy</title></svelte:head>

<main>
	<div class="card">
		<Logo />
		{#if step === 'code'}
			<div class="head">
				<h1>Join the session</h1>
				<p>Enter the code from your teacher’s slide.</p>
			</div>
			<form onsubmit={lookup} novalidate>
				<TextField label="Session code" bind:value={code} placeholder="ABC234" mono {error} required />
				<Button type="submit" block loading={busy}>Join</Button>
			</form>
		{:else}
			<div class="head">
				<h1>{found?.title}</h1>
				<p>Your teacher sees your name with your answers. Enter it to join.</p>
			</div>
			<form onsubmit={submitName} novalidate>
				<TextField label="Your name" bind:value={name} placeholder="e.g. Anna Huber" {error} required />
				<Button type="submit" block loading={busy}>Join</Button>
				<Button variant="ghost" block onclick={() => ((step = 'code'), (error = null))}>Back</Button>
			</form>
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
	form {
		display: flex;
		flex-direction: column;
		gap: 16px;
	}
</style>
