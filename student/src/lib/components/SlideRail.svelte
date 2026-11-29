<script lang="ts">
	import type { Snippet } from 'svelte';
	import { onMount } from 'svelte';
	import { t } from '#lib/i18n/index.svelte.js';
	import { rail } from '#lib/rail.svelte.js';
	import Icon from './Icon.svelte';

	// The slide list beside the stage (side-by-side layout only; narrow screens use the list below the
	// stage). Collapses to a narrow strip with just the toggle; the page grid reads `rail.collapsed`.
	interface Props {
		head: Snippet;
		/** Slide number shown in the collapsed strip. */
		current?: number;
		children: Snippet;
	}
	let { head, current, children }: Props = $props();

	onMount(() => rail.restore());
</script>

<aside class="rail" class:collapsed={rail.collapsed}>
	<button
		type="button"
		class="toggle"
		aria-expanded={!rail.collapsed}
		aria-controls="rail-content"
		aria-label={rail.collapsed ? t.common.expandRail : t.common.collapseRail}
		title={rail.collapsed ? t.common.expandRail : t.common.collapseRail}
		onclick={() => rail.toggle()}
	>
		<Icon name={rail.collapsed ? 'panel-open' : 'panel-close'} />
	</button>
	{#if rail.collapsed && current}<span class="cur mono t-label-m" aria-hidden="true">{current}</span>{/if}
	<div id="rail-content" class="content" hidden={rail.collapsed}>
		<div class="rail-head">{@render head()}</div>
		{@render children()}
	</div>
</aside>

<style>
	.rail {
		display: none;
		position: relative;
		padding: var(--space-6) var(--space-4);
		border-right: var(--border-width-thin) solid var(--color-border-default);
		background: var(--color-bg-surface);
		overflow: hidden;
	}
	@media (min-width: 900px) {
		.rail {
			display: block;
		}
	}
	.rail.collapsed {
		flex-direction: column;
		align-items: center;
		gap: var(--space-3);
		padding: var(--space-6) var(--space-2);
	}
	@media (min-width: 900px) {
		.rail.collapsed {
			display: flex;
		}
	}
	.mono {
		font-family: var(--font-mono);
	}
	.cur {
		color: var(--color-text-muted);
	}
	.content[hidden] {
		display: none;
	}
	.rail-head {
		padding: 0 var(--space-3);
		padding-right: calc(var(--space-3) + 40px);
	}
	.toggle {
		position: absolute;
		top: var(--space-4);
		right: var(--space-2);
		display: inline-grid;
		place-items: center;
		width: 40px;
		height: 40px;
		padding: 0;
		border: 0;
		border-radius: var(--radius-md);
		background: transparent;
		color: var(--color-text-secondary);
		cursor: pointer;
	}
	.toggle:hover {
		background: var(--color-bg-subtle);
	}
	.collapsed .toggle {
		position: static;
	}
	.toggle:focus-visible {
		outline: 2px solid var(--color-border-focus, currentColor);
		outline-offset: 2px;
	}
</style>
