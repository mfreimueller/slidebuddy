<script lang="ts">
	import { goto } from '$app/navigation';
	import { api } from '#lib/api.js';
	import { auth, type Teacher } from '#lib/auth.svelte.js';
	import Button from '#lib/components/Button.svelte';
	import TextField from '#lib/components/TextField.svelte';
	import { errorText, t } from '#lib/i18n/index.svelte.js';
	import { passwordLoginPath, type SignInProvider } from '#lib/signin.js';

	let { provider }: { provider: SignInProvider } = $props();

	let username = $state('');
	let password = $state('');
	let error = $state<string | null>(null);
	let sending = $state(false);

	async function submit(e: SubmitEvent) {
		e.preventDefault();
		error = null;
		sending = true;
		try {
			const res = await api<{ token: string; expiresAt: string; teacher: Teacher }>(passwordLoginPath(provider.id), {
				method: 'POST',
				body: { username: username.trim(), password },
				auth: false
			});
			auth.set(res);
			await goto('/decks', { replaceState: true });
		} catch (err) {
			error = errorText(err);
			password = '';
		} finally {
			sending = false;
		}
	}
</script>

<form onsubmit={submit} novalidate aria-label={provider.label}>
	<TextField label={t.auth.usernameLabel} autocomplete="username" bind:value={username} required />
	<TextField label={t.auth.passwordLabel} type="password" autocomplete="current-password" bind:value={password} {error} required />
	<Button type="submit" block loading={sending}>{t.auth.signInButton}</Button>
</form>

<style>
	form {
		display: flex;
		flex-direction: column;
		gap: 16px;
	}
</style>
