<script lang="ts">
	import { page } from '$app/state';
	import Button from '#lib/components/Button.svelte';
	import Logo from '#lib/components/Logo.svelte';
	import TextField from '#lib/components/TextField.svelte';

	// The QR code links here with ?code=ABC123; manual visitors type the code.
	let code = $state((page.url.searchParams.get('code') ?? '').toUpperCase());
	let error = $state<string | null>(null);
	let notice = $state<string | null>(null);

	function submit(e: SubmitEvent) {
		e.preventDefault();
		error = null;
		notice = null;
		const cleaned = code.replace(/\s+/g, '').toUpperCase();
		if (!/^[A-Z0-9]{6}$/.test(cleaned)) {
			error = 'Codes have 6 letters or digits.';
			return;
		}
		code = cleaned;
		// TODO(milestone 3): join the session via POST /student/sessions/:code/join
		// and move on to the name screen or the lobby.
		notice = 'This is the scaffold — joining live sessions arrives in milestone 3.';
	}
</script>

<svelte:head><title>Join · SlideBuddy</title></svelte:head>

<main>
	<div class="card">
		<Logo />
		<div class="head">
			<h1>Join the session</h1>
			<p>Enter the code from your teacher’s slide.</p>
		</div>
		<form onsubmit={submit} novalidate>
			<TextField label="Session code" bind:value={code} placeholder="ABC123" mono {error} required />
			<Button type="submit" block>Join</Button>
		</form>
		{#if notice}
			<p class="notice" role="status">{notice}</p>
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
	.notice {
		padding: 12px 14px;
		border-radius: var(--radius);
		background: var(--warn-soft);
		color: var(--warn);
		font-size: 13px;
	}
</style>
