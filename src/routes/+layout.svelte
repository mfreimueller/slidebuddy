<script lang="ts">
	import '../app.css';
	import favicon from '#lib/assets/favicon.svg';
	import { onMount } from 'svelte';
	import { api } from '#lib/api.js';
	import { compareApiVersion, versionMessage, type VersionStatus } from '#lib/api_version.js';
	import { t } from '#lib/i18n/index.svelte.js';

	let { children } = $props();
	let status = $state<VersionStatus>('ok');
	let dismissed = $state(false);
	const banner = $derived(dismissed ? null : versionMessage(status));

	// One non-blocking check; any failure is ignored so the app never depends on /health.
	onMount(async () => {
		try {
			const h = await api<{ apiVersion?: unknown }>('/health');
			status = compareApiVersion(h?.apiVersion);
		} catch {
			/* ignore */
		}
	});
</script>

<svelte:head>
	<link rel="icon" href={favicon} />
	<title>SlideBuddy</title>
</svelte:head>

{#if banner}
	<div class="version-banner" role="status">
		<span>{banner}</span>
		<button type="button" onclick={() => (dismissed = true)}>{t.common.dismiss}</button>
	</div>
{/if}

{@render children()}

<style>
	.version-banner {
		display: flex;
		gap: 1rem;
		align-items: center;
		justify-content: space-between;
		padding: 0.5rem 1rem;
		background: #fff3cd;
		color: #3d2e00;
		border-bottom: 1px solid #e0c36a;
		font-size: 0.95rem;
	}
	.version-banner button {
		font: inherit;
		cursor: pointer;
		background: transparent;
		border: 1px solid currentColor;
		border-radius: 0.25rem;
		padding: 0.15rem 0.6rem;
		color: inherit;
	}
</style>
