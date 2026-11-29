<script lang="ts">
	import { i18n, setLocale, t, type Locale } from '#lib/i18n/index.svelte.js';

	const options: Locale[] = ['de', 'en'];
</script>

<div class="switch" role="group" aria-label={t.lang.label}>
	{#each options as l (l)}
		<button type="button" class:on={i18n.locale === l} aria-pressed={i18n.locale === l} lang={l} onclick={() => setLocale(l)}>
			{t.lang[l]}
		</button>
	{/each}
</div>

<style>
	.switch {
		display: inline-flex;
		border: var(--border-width-default) solid var(--color-border-strong);
		border-radius: var(--radius-full);
		background: var(--color-bg-surface);
		overflow: hidden;
	}
	button {
		min-width: 44px;
		min-height: 36px;
		padding: 0 12px;
		font: 700 14px/18px var(--font-sans);
		color: var(--color-text-secondary);
		background: transparent;
		border: 0;
		cursor: pointer;
	}
	button.on {
		background: var(--color-bg-selected);
		color: var(--color-text-action);
	}
	button:focus-visible {
		outline: 2px solid var(--color-text-action);
		outline-offset: -2px;
	}
</style>
