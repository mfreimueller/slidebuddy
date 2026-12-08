<script lang="ts">
	import { goto } from '$app/navigation';
	import { page } from '$app/state';
	import { onMount } from 'svelte';
	import { api, ApiError } from '#lib/api.js';
	import Button from '#lib/components/Button.svelte';
	import TextField from '#lib/components/TextField.svelte';
	import { errorText, t } from '#lib/i18n/index.svelte.js';
	import {
		DEFAULT_METHODS,
		emailOnly,
		loginErrorKey,
		requestLinkPath,
		signInMethods,
		startUrl,
		type SignInMethods,
		type SignInProvider
	} from '#lib/signin.js';
	import PasswordLogin from './PasswordLogin.svelte';

	// null until the provider list is here, so a non-default setup never flashes the e-mail form.
	let methods = $state<SignInMethods | null>(null);
	const simple = $derived(methods !== null && emailOnly(methods));
	const errorKey = loginErrorKey(page.url.searchParams.get('error'));

	onMount(async () => {
		try {
			methods = signInMethods(await api<SignInProvider[]>('/teacher/auth/providers', { auth: false }));
		} catch {
			// Cannot tell what is enabled: the e-mail form is the safe default (the request itself reports a dead server).
			methods = DEFAULT_METHODS;
		}
	});

	let email = $state('');
	let error = $state<string | null>(null);
	let sending = $state(false);

	async function submit(e: SubmitEvent) {
		e.preventDefault();
		error = null;
		sending = true;
		try {
			await api(requestLinkPath(methods?.email ?? 'email'), { method: 'POST', body: { email }, auth: false });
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
	{#if methods}
		<p>{simple ? t.auth.signInIntro : t.auth.signInIntroMulti}</p>
	{/if}
</div>

{#if errorKey}
	<p class="banner" role="alert">{t.auth[errorKey]}</p>
{/if}

{#if methods}
	{#each methods.redirect as provider (provider.id)}
		<Button variant="secondary" block href={startUrl(provider.id)}>{t.auth.signInWith(provider.label)}</Button>
	{/each}

	{#each methods.password as provider (provider.id)}
		<section class="method">
			<h2>{provider.label}</h2>
			<PasswordLogin {provider} />
		</section>
	{/each}

	{#if methods.email}
		<section class="method">
			{#if !simple}<p class="muted">{t.auth.emailIntro}</p>{/if}
			<form onsubmit={submit} novalidate>
				<TextField label={t.auth.emailLabel} type="email" autocomplete="email" bind:value={email} {error} required />
				<Button type="submit" block loading={sending}>{t.auth.sendLink}</Button>
			</form>
		</section>
	{/if}

	<p class="note">{t.auth.note}</p>
{/if}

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
	.banner {
		padding: 12px 16px;
		border-radius: var(--radius-md);
		background: var(--color-bg-incorrect);
		color: var(--color-text-danger);
		font-size: 14px;
		line-height: 1.5;
	}
	.method {
		display: flex;
		flex-direction: column;
		gap: 12px;
	}
	h2 {
		font: 700 16px/22px var(--font-sans);
	}
	.muted {
		color: var(--color-text-muted);
		font-size: 15px;
		line-height: 1.5;
	}
	form {
		display: flex;
		flex-direction: column;
		gap: 16px;
	}
</style>
