<script lang="ts" module>
	export interface MenuItem {
		label: string;
		onselect: () => void;
		danger?: boolean;
		disabled?: boolean;
	}
</script>

<script lang="ts">
	import { tick } from 'svelte';

	interface Props {
		items: MenuItem[];
		/** Accessible name of the menu. */
		label: string;
		open: boolean;
		/** Viewport position of the menu's top left corner. */
		pos: { x: number; y: number };
		onclose: () => void;
	}
	let { items, label, open, pos, onclose }: Props = $props();

	let menu = $state<HTMLUListElement>();
	let opener: Element | null = null;

	$effect(() => {
		if (!open) return;
		opener = document.activeElement;
		void tick().then(() => menu?.querySelector<HTMLButtonElement>('button:not(:disabled)')?.focus());
		const away = (e: PointerEvent) => {
			if (menu && !menu.contains(e.target as Node)) close(false);
		};
		window.addEventListener('pointerdown', away, true);
		return () => window.removeEventListener('pointerdown', away, true);
	});

	function close(restoreFocus = true) {
		onclose();
		if (restoreFocus && opener instanceof HTMLElement) opener.focus();
	}

	function onkeydown(e: KeyboardEvent) {
		const buttons = [...(menu?.querySelectorAll<HTMLButtonElement>('button:not(:disabled)') ?? [])];
		const i = buttons.indexOf(document.activeElement as HTMLButtonElement);
		if (e.key === 'Escape') {
			e.preventDefault();
			e.stopPropagation();
			close();
		} else if (e.key === 'ArrowDown') {
			e.preventDefault();
			buttons[(i + 1) % buttons.length]?.focus();
		} else if (e.key === 'ArrowUp') {
			e.preventDefault();
			buttons[(i - 1 + buttons.length) % buttons.length]?.focus();
		} else if (e.key === 'Tab') {
			close(false);
		}
	}

	function choose(item: MenuItem) {
		close();
		item.onselect();
	}

	// Keep the menu inside the viewport.
	const left = $derived(Math.max(8, Math.min(pos.x, (typeof window === 'undefined' ? 1200 : window.innerWidth) - 220)));
	const top = $derived(Math.max(8, Math.min(pos.y, (typeof window === 'undefined' ? 800 : window.innerHeight) - items.length * 40 - 16)));
</script>

{#if open}
	<ul bind:this={menu} class="menu" role="menu" aria-label={label} style:left="{left}px" style:top="{top}px" {onkeydown}>
		{#each items as item (item.label)}
			<li role="none">
				<button type="button" role="menuitem" class:danger={item.danger} disabled={item.disabled} onclick={() => choose(item)}>
					{item.label}
				</button>
			</li>
		{/each}
	</ul>
{/if}

<style>
	.menu {
		position: fixed;
		z-index: 50;
		min-width: 200px;
		margin: 0;
		padding: var(--space-1);
		border: var(--border-width-thin) solid var(--color-border-default);
		border-radius: var(--radius-md);
		background: var(--color-bg-surface);
		box-shadow: 0 12px 32px rgb(22 24 29 / 0.18);
		list-style: none;
	}
	button {
		display: block;
		width: 100%;
		padding: 9px var(--space-3);
		border: 0;
		border-radius: var(--radius-sm);
		background: none;
		color: var(--color-text-primary);
		font: 600 15px/20px var(--font-sans);
		text-align: left;
		cursor: pointer;
	}
	button:hover:not(:disabled),
	button:focus-visible {
		background: var(--color-bg-subtle);
	}
	button.danger {
		color: var(--color-text-danger);
	}
	button:disabled {
		opacity: 0.5;
		cursor: not-allowed;
	}
</style>
