<script lang="ts">
	import { goto } from '$app/navigation';
	import { page } from '$app/state';
	import { onMount } from 'svelte';
	import { api, ApiError } from '#lib/api.js';
	import { auth, type Teacher } from '#lib/auth.svelte.js';
	import Button from '#lib/components/Button.svelte';
	import Icon from '#lib/components/Icon.svelte';
	import { errorText, t } from '#lib/i18n/index.svelte.js';

	let phase = $state<'checking' | 'expired' | 'invalid' | 'error'>('checking');
	let errorMessage = $state('');

	onMount(async () => {
		const token = page.url.searchParams.get('token');
		if (!token) {
			phase = 'invalid';
			return;
		}
		try {
			const res = await api<{ token: string; expiresAt: string; teacher: Teacher }>('/teacher/auth/verify', {
				method: 'POST',
				body: { token },
				auth: false
			});
			auth.set(res);
			await goto('/decks', { replaceState: true });
		} catch (err) {
			if (err instanceof ApiError && err.code === 'LINK_EXPIRED') phase = 'expired';
			else if (err instanceof ApiError && err.code === 'LINK_INVALID') phase = 'invalid';
			else {
				phase = 'error';
				errorMessage = errorText(err);
			}
		}
	});
</script>

<svelte:head><title>{t.common.pageTitle(t.auth.checkingPageTitle)}</title></svelte:head>

{#if phase === 'checking'}
	<p class="checking" role="status">{t.auth.checking}</p>
{:else if phase === 'expired'}
	<div class="icon warn" aria-hidden="true"><Icon name="hourglass" size={26} /></div>
	<div class="head">
		<h1>{t.auth.expiredTitle}</h1>
		<p>{t.auth.expiredText}</p>
	</div>
	<Button block href="/login">{t.auth.newLink}</Button>
{:else if phase === 'invalid'}
	<div class="icon warn" aria-hidden="true"><Icon name="hourglass" size={26} /></div>
	<div class="head">
		<h1>{t.auth.invalidTitle}</h1>
		<p>{t.auth.invalidText}</p>
	</div>
	<Button block href="/login">{t.auth.newLink}</Button>
{:else}
	<div class="head">
		<h1>{t.auth.failedTitle}</h1>
		<p>{errorMessage}</p>
	</div>
	<Button block href="/login">{t.auth.backToSignIn}</Button>
{/if}

<style>
	.checking {
		color: var(--color-text-muted);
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
	.warn {
		background: var(--color-bg-partial);
		color: var(--color-text-partial);
	}
	.head {
		display: flex;
		flex-direction: column;
		gap: 8px;
	}
	h1 {
		font: 700 32px/40px var(--font-sans);
		letter-spacing: -0.01em;
	}
	.head p {
		color: var(--color-text-muted);
		font-size: 15px;
	}
</style>
