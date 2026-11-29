<script lang="ts">
	import { page } from '$app/state';
	import { api, ApiError } from '#lib/api.js';
	import Badge from '#lib/components/Badge.svelte';
	import Button from '#lib/components/Button.svelte';
	import Checkbox from '#lib/components/Checkbox.svelte';
	import Logo from '#lib/components/Logo.svelte';
	import TextField from '#lib/components/TextField.svelte';
	import { session } from '#lib/session.svelte.js';

	interface Found {
		title: string;
		nameMode: 'named' | 'anonymous';
		status: string;
		joinLocked: boolean;
	}

	const NAME_KEY = 'slidebuddy.student.name';

	function rememberedName(): string {
		try {
			return localStorage.getItem(NAME_KEY) ?? '';
		} catch {
			return '';
		}
	}

	// The QR code links here with ?code=ABC123; manual visitors type the code.
	let code = $state((page.url.searchParams.get('code') ?? '').toUpperCase());
	let name = $state(rememberedName());
	let remember = $state(true);
	let step = $state<'code' | 'name'>('code');
	let found = $state<Found | null>(null);
	let error = $state<string | null>(null);
	let busy = $state(false);

	function friendly(err: unknown): string {
		if (!(err instanceof ApiError)) return 'Something went wrong.';
		switch (err.code) {
			case 'CODE_NOT_FOUND':
				return 'We couldn’t find a presentation with this code. Check the spelling.';
			case 'SESSION_ENDED':
				return 'This presentation has ended.';
			case 'JOIN_LOCKED':
				return 'The teacher has locked this presentation. Ask them to let you in.';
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
				error = 'The teacher has locked this presentation. Ask them to let you in.';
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
		try {
			if (remember) localStorage.setItem(NAME_KEY, name.trim());
			else localStorage.removeItem(NAME_KEY);
		} catch {
			// Storage blocked: the name just isn't remembered.
		}
		// P9: navigate to the live viewer once it exists.
	}
</script>

<svelte:head><title>Join · SlideBuddy</title></svelte:head>

<main>
	<div class="card">
		<Logo />
		{#if step === 'code'}
			<div class="head">
				<h1 class="t-h1">Join the presentation</h1>
				<p class="t-body-l">Enter the code from your teacher’s slide.</p>
			</div>
			<form onsubmit={lookup} novalidate>
				<TextField label="Presentation code" bind:value={code} placeholder="ABC234" mono {error} required />
				<Button type="submit" size="l" block loading={busy}>Join</Button>
			</form>
		{:else}
			<div class="head">
				{#if found?.title}<span class="chip"><Badge tone="neutral">{found.title}</Badge></span>{/if}
				<h1 class="t-h1">What’s your name?</h1>
				<p class="t-body-l">Only your teacher sees your name. The projector shows your initials at most.</p>
			</div>
			<form onsubmit={submitName} novalidate>
				<TextField label="Your name" bind:value={name} placeholder="e.g. Anna Berger" {error} required />
				<Checkbox bind:checked={remember}>Remember my name on this device</Checkbox>
				<Button type="submit" size="l" block loading={busy}>Join presentation</Button>
				<Button variant="ghost" block onclick={() => ((step = 'code'), (error = null))}>Use a different code</Button>
			</form>
		{/if}
	</div>
</main>

<style>
	main {
		display: grid;
		place-items: center;
		min-height: 100vh;
		padding: var(--space-6) var(--space-5);
	}
	.card {
		display: flex;
		flex-direction: column;
		gap: var(--space-8);
		width: 100%;
		max-width: 400px;
	}
	.head {
		display: flex;
		flex-direction: column;
		gap: var(--space-3);
	}
	.chip {
		align-self: flex-start;
	}
	.head p {
		color: var(--color-text-secondary);
	}
	form {
		display: flex;
		flex-direction: column;
		gap: var(--space-4);
	}
</style>
