<script lang="ts">
	import { goto } from '$app/navigation';
	import { page } from '$app/state';
	import { api } from '#lib/api.js';
	import { auth } from '#lib/auth.svelte.js';
	import Avatar from '#lib/components/Avatar.svelte';
	import Icon from '#lib/components/Icon.svelte';
	import LanguageSwitch from '#lib/components/LanguageSwitch.svelte';
	import Logo from '#lib/components/Logo.svelte';
	import { t } from '#lib/i18n/index.svelte.js';
	import { nav as navHint } from '#lib/nav.svelte.js';

	let { children } = $props();

	const initials = $derived(
		(auth.teacher?.displayName ?? '')
			.split(/\s+/)
			.map((w) => w[0])
			.slice(0, 2)
			.join('')
			.toUpperCase()
	);

	// `also` lists further route prefixes that keep an entry active (presentations belong to a deck).
	const nav = $derived([
		{ href: '/decks', label: t.nav.decks, also: ['/presentations'] },
		{ href: '/courses', label: t.nav.courses, also: [] as string[] }
	]);
	const isActive = (item: { href: string; also: string[] }) =>
		navHint.section ? item.href === navHint.section : [item.href, ...item.also].some((p) => page.url.pathname === p || page.url.pathname.startsWith(p + '/'));

	async function signOut() {
		try {
			await api('/teacher/auth/logout', { method: 'POST', body: {} });
		} catch {
			// Signing out locally is enough if the server cannot be reached.
		}
		auth.clear();
		await goto('/login');
	}
</script>

<div class="app">
	<aside>
		<Logo />
		<nav aria-label={t.nav.main}>
			{#each nav as item}
				<a href={item.href} aria-current={isActive(item) ? 'page' : undefined}>{item.label}</a>
			{/each}
		</nav>
		<div class="grow"></div>
		<LanguageSwitch />
		<div class="user">
			<Avatar {initials} />
			<div class="who">
				<strong>{auth.teacher?.displayName}</strong>
				<span>{auth.teacher?.email}</span>
			</div>
			<button class="signout" onclick={signOut} aria-label={t.nav.signOut} title={t.nav.signOut}>
				<Icon name="log-out" size={18} />
			</button>
		</div>
	</aside>
	<main>{@render children()}</main>
</div>

<style>
	.app {
		display: grid;
		grid-template-columns: 240px minmax(0, 1fr);
		min-height: 100vh;
	}
	aside {
		display: flex;
		flex-direction: column;
		gap: var(--space-6);
		padding: var(--space-5) var(--space-4);
		background: var(--color-bg-surface);
		border-right: var(--border-width-thin) solid var(--color-border-default);
	}
	aside :global(.logo) {
		padding: 0 var(--space-2);
	}
	nav {
		display: flex;
		flex-direction: column;
		gap: var(--space-1);
	}
	nav a {
		padding: 10px var(--space-3);
		border-radius: var(--radius-md);
		color: var(--color-text-secondary);
		font: 600 15px/20px var(--font-sans);
		text-decoration: none;
	}
	nav a:hover {
		background: var(--color-bg-subtle);
	}
	nav a[aria-current='page'] {
		background: var(--color-bg-selected);
		color: var(--color-text-info);
		font-weight: 700;
	}
	.grow {
		flex: 1;
	}
	.user {
		display: flex;
		align-items: center;
		gap: 10px;
		min-width: 0;
	}
	.who {
		display: flex;
		flex-direction: column;
		flex: 1;
		min-width: 0;
		font-size: 13px;
		line-height: 16px;
	}
	.who strong {
		font-weight: 700;
	}
	.who span {
		overflow: hidden;
		color: var(--color-text-muted);
		font-size: 12px;
		text-overflow: ellipsis;
		white-space: nowrap;
	}
	.signout {
		display: grid;
		place-items: center;
		width: 32px;
		height: 32px;
		padding: 0;
		border: 0;
		border-radius: var(--radius-sm);
		background: none;
		color: var(--color-text-muted);
		cursor: pointer;
	}
	.signout:hover {
		background: var(--color-bg-subtle);
	}
	main {
		padding: var(--space-10) var(--space-12);
	}
	@media (max-width: 900px) {
		.app {
			grid-template-columns: minmax(0, 1fr);
		}
		aside {
			flex-direction: row;
			flex-wrap: wrap;
			align-items: center;
			border-right: 0;
			border-bottom: var(--border-width-thin) solid var(--color-border-default);
		}
		.who {
			display: none;
		}
		main {
			padding: var(--space-6) var(--space-4);
		}
	}
</style>
