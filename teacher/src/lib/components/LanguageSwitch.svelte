<script lang="ts">
	import { getLocale, setLocale, t, type Locale } from '#lib/i18n/index.svelte.js';

	const locales: Locale[] = ['de', 'en'];
</script>

<div class="switch" role="group" aria-label={t.common.language}>
	{#each locales as l (l)}
		<button type="button" lang={l} aria-pressed={getLocale() === l} aria-label={t.lang[l]} title={t.lang[l]} onclick={() => setLocale(l)}>
			{l.toUpperCase()}
		</button>
	{/each}
</div>

<style>
	.switch {
		display: inline-flex;
		padding: 2px;
		border: var(--border-width-thin) solid var(--color-border-default);
		border-radius: var(--radius-full);
		background: var(--color-bg-surface);
	}
	button {
		min-width: 36px;
		padding: 4px 10px;
		border: 0;
		border-radius: var(--radius-full);
		background: none;
		color: var(--color-text-muted);
		font: 700 13px/18px var(--font-sans);
		letter-spacing: 0.04em;
		cursor: pointer;
	}
	button:hover {
		background: var(--color-bg-subtle);
	}
	button[aria-pressed='true'] {
		background: var(--color-bg-primary);
		color: var(--color-text-inverse);
	}
</style>
