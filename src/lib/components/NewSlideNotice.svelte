<script lang="ts">
	import { onDestroy } from 'svelte';
	import { t } from '#lib/i18n/index.svelte.js';
	import Button from './Button.svelte';
	import Icon from './Icon.svelte';

	// "Slide N is here": shown when the presenter unlocks a newer slide and the student stayed behind.
	// It never takes focus and never times out. Rendered once, inside the slide stage, so native
	// fullscreen (which shows only the stage's descendants) shows it too.
	interface Props {
		/** The newest slide. */
		newest: number;
		/** The slide the student is on. */
		current: number;
		/** True while the stage is in fullscreen or focus view: the notice sits above the bottom controls. */
		fs?: boolean;
		ongo: () => void;
		ondismiss: () => void;
	}
	let { newest, current, fs = false, ongo, ondismiss }: Props = $props();

	let el = $state<HTMLElement>();
	let h = $state(0);
	let wide = $state(false);

	$effect(() => {
		const mq = window.matchMedia('(min-width: 900px)');
		wide = mq.matches;
		const on = () => (wide = mq.matches);
		mq.addEventListener('change', on);
		return () => mq.removeEventListener('change', on);
	});

	// Publish how much of the page bottom the notice covers, so page padding and the sticky submit bar
	// can keep clear of it. On wide screens it sits in the corner and covers nothing that matters.
	// In fullscreen it sits above the controls: the gap to them counts too.
	const FS_GAP = 12;
	function publish(px: number) {
		document.documentElement.style.setProperty('--notice-h', `${px}px`);
	}
	$effect(() => {
		if (!el) return;
		if (wide && !fs) return publish(0);
		if (fs) return publish(h + FS_GAP);
		const measure = () => {
			if (el) publish(Math.max(0, window.innerHeight - el.getBoundingClientRect().top));
		};
		measure();
		window.addEventListener('resize', measure);
		return () => window.removeEventListener('resize', measure);
	});
	onDestroy(() => {
		if (typeof document !== 'undefined') document.documentElement.style.removeProperty('--notice-h');
	});
</script>

<div class="notice" class:fs bind:this={el} bind:clientHeight={h}>
	<span class="icon" aria-hidden="true"><Icon name="arrow-right" size={20} /></span>
	<div class="text">
		<p class="title">{t.live.noticeTitle(newest)}</p>
		<p class="body">{t.live.noticeBody(current)}</p>
	</div>
	<div class="go">
		<Button size="m" onclick={ongo}>
			<span class="long">{t.live.noticeGo(newest)}</span>
			<span class="short">{t.live.noticeView}</span>
		</Button>
	</div>
	<button type="button" class="close" aria-label={t.live.noticeDismiss} onclick={ondismiss}>
		<Icon name="x" size={20} />
	</button>
</div>

<style>
	.notice {
		position: fixed;
		z-index: 40;
		display: flex;
		align-items: center;
		gap: var(--space-3);
		left: max(var(--space-4), env(safe-area-inset-left));
		right: max(var(--space-4), env(safe-area-inset-right));
		bottom: max(var(--space-4), env(safe-area-inset-bottom));
		padding: var(--space-3) var(--space-2) var(--space-3) var(--space-4);
		border: var(--border-width-default) solid var(--color-border-selected);
		border-radius: var(--radius-lg);
		background: var(--color-bg-surface);
		color: var(--color-text-primary);
		box-shadow: 0 8px 24px rgb(26 31 54 / 0.18);
	}
	/* Inside fullscreen: above the bottom controls (their height is published by the stage). */
	.notice.fs {
		z-index: 5;
		bottom: calc(env(safe-area-inset-bottom) + var(--stage-controls-h, 0px) + 12px);
	}
	@media (prefers-reduced-motion: no-preference) {
		.notice {
			animation: rise 0.2s ease-out;
		}
		@keyframes rise {
			from {
				opacity: 0;
				transform: translateY(8px);
			}
		}
	}
	.icon {
		display: grid;
		place-items: center;
		width: 36px;
		height: 36px;
		flex-shrink: 0;
		border-radius: var(--radius-full);
		background: var(--color-bg-selected);
		color: var(--color-text-action);
	}
	.text {
		flex: 1;
		min-width: 0;
	}
	.title {
		font: 700 15px/20px var(--font-sans);
	}
	.body {
		color: var(--color-text-muted);
		font: 400 14px/20px var(--font-sans);
	}
	.go {
		flex-shrink: 0;
	}
	.short {
		display: inline;
	}
	.long {
		display: none;
	}
	.close {
		display: grid;
		place-items: center;
		width: 44px;
		height: 44px;
		flex-shrink: 0;
		border: 0;
		border-radius: var(--radius-md);
		background: transparent;
		color: var(--color-text-secondary);
		cursor: pointer;
	}
	.close:hover {
		background: var(--color-bg-subtle);
	}
	.close:focus-visible {
		outline: 2px solid var(--color-border-selected);
		outline-offset: 2px;
	}
	/* Phone in landscape: compact row at the bottom right. */
	@media (max-width: 899px) and (orientation: landscape) and (max-height: 520px) {
		.notice {
			left: auto;
			width: min(358px, calc(100% - var(--space-8)));
			padding-block: var(--space-2);
		}
		.icon,
		.body {
			display: none;
		}
	}
	/* Desktop: a card in the bottom right corner. */
	@media (min-width: 900px) {
		.notice {
			left: auto;
			right: var(--space-6);
			width: 340px;
			flex-wrap: wrap;
			align-items: flex-start;
			padding: var(--space-4);
		}
		.notice:not(.fs) {
			bottom: var(--space-6);
		}
		.text {
			flex-basis: calc(100% - 100px);
		}
		.go {
			order: 3;
			flex-basis: 100%;
		}
		.close {
			order: 2;
			margin: calc(var(--space-2) * -1) calc(var(--space-2) * -1) 0 0;
		}
		.go :global(.btn) {
			width: 100%;
		}
		.short {
			display: none;
		}
		.long {
			display: inline;
		}
	}
</style>
