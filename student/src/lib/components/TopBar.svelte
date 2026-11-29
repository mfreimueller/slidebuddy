<script lang="ts">
	import Logo from './Logo.svelte';
	import LanguageSwitch from './LanguageSwitch.svelte';

	// The name chip shows the student's own name: fine on their own device.
	let { name }: { name?: string } = $props();
</script>

<header>
	<Logo />
	<div class="right">
		<LanguageSwitch />
		{#if name}
			<span class="chip"><span class="dot" aria-hidden="true"></span>{name}</span>
		{/if}
	</div>
</header>

<style>
	header {
		display: flex;
		align-items: center;
		justify-content: space-between;
		gap: var(--space-3);
		padding: var(--space-5);
	}
	.right {
		display: flex;
		align-items: center;
		gap: var(--space-3);
		min-width: 0;
	}
	.chip {
		display: inline-flex;
		align-items: center;
		gap: var(--space-2);
		min-width: 0;
		max-width: 100%;
		padding: 6px 14px;
		border: var(--border-width-default) solid var(--color-border-strong);
		border-radius: var(--radius-full);
		background: var(--color-bg-surface);
		font: 700 14px/18px var(--font-sans);
		overflow: hidden;
		text-overflow: ellipsis;
		white-space: nowrap;
	}
	.dot {
		width: 8px;
		height: 8px;
		flex-shrink: 0;
		border-radius: var(--radius-full);
		background: var(--color-status-online);
	}
	@media (min-width: 900px) {
		header {
			padding: var(--space-4) var(--space-8);
			border-bottom: var(--border-width-thin) solid var(--color-border-default);
		}
	}
</style>
