<script lang="ts">
	import { goto } from '$app/navigation';
	import { api, ApiError } from '#lib/api.js';
	import Button from '#lib/components/Button.svelte';
	import TextField from '#lib/components/TextField.svelte';
	import { errorText, t } from '#lib/i18n/index.svelte.js';

	let email = $state('');
	let error = $state<string | null>(null);
	let sending = $state(false);

	async function submit(e: SubmitEvent) {
		e.preventDefault();
		error = null;
		sending = true;
		try {
			await api('/teacher/auth/request-link', { method: 'POST', body: { email }, auth: false });
			await goto(`/login/sent?email=${encodeURIComponent(email.trim())}`);
		} catch (err) {
			error = friendly(err);
		} finally {
			sending = false;
		}
	}

	function friendly(err: unknown): string {
		if (err instanceof ApiError && err.code === 'VALIDATION') return t.auth.invalidEmail;
		return errorText(err);
	}
</script>

<svelte:head><title>{t.common.pageTitle(t.auth.signInTitle)}</title></svelte:head>

<div class="head">
	<h1>{t.auth.signInTitle}</h1>
	<p>{t.auth.signInIntro}</p>
</div>

<form onsubmit={submit} novalidate>
	<TextField label={t.auth.emailLabel} type="email" autocomplete="email" bind:value={email} {error} required />
	<Button type="submit" block loading={sending}>{t.auth.sendLink}</Button>
</form>

<p class="note">{t.auth.note}</p>

<style>
	.head {
		display: flex;
		flex-direction: column;
		gap: 8px;
	}
	h1 {
		font: 700 32px/40px var(--font-sans);
		letter-spacing: -0.01em;
	}
	.head p,
	.note {
		color: var(--color-text-muted);
		font-size: 15px;
		line-height: 1.5;
	}
	.note {
		font-size: 13px;
	}
	form {
		display: flex;
		flex-direction: column;
		gap: 16px;
	}
</style>
