<script lang="ts">
	import type { Snippet } from 'svelte';
	import { onDestroy, onMount } from 'svelte';
	import {
		currentFullscreenElement,
		exitFullscreen,
		fitBox,
		fullscreenSupport,
		requestFullscreen,
		swipeDirection,
		type FsDocument,
		type FsElement
	} from '#lib/fullscreen.js';
	import { t } from '#lib/i18n/index.svelte.js';
	import Button from './Button.svelte';
	import Icon from './Icon.svelte';

	// The slide viewer: the slide (or exercise) plus its prev/next controls, and a fullscreen mode.
	// Where the browser has element fullscreen it is used; otherwise (iPhone Safari) a fixed CSS
	// overlay does the same job. Unmounting this component (e.g. the presentation ended) leaves
	// both, so whatever replaces the viewer is never shown underneath a fullscreen layer.
	interface Props {
		/** 'slide': a 16:9 slide scaled to fit. 'scroll': free-form content (exercises) that scrolls. */
		fit?: 'slide' | 'scroll';
		hasPrev: boolean;
		hasNext: boolean;
		onprev: () => void;
		onnext: () => void;
		/** Position text between the buttons, e.g. "Slide 3 of 9". */
		position: string;
		/** Shown above the content in both modes (e.g. the "Answer now" banner). */
		banner?: Snippet;
		/** The new-slide notice; gets true while in fullscreen/focus. Rendered once, inside the stage. */
		notice?: Snippet<[boolean]>;
		children: Snippet;
	}
	let { fit = 'slide', hasPrev, hasNext, onprev, onnext, position, banner, notice, children }: Props = $props();

	let stageEl = $state<HTMLElement>();
	let mode = $state<'off' | 'native' | 'focus'>('off');
	const active = $derived(mode !== 'off');

	let bodyW = $state(0);
	let bodyH = $state(0);
	const box = $derived(fitBox(bodyW, bodyH));

	let shown = $state(true);
	let timer: ReturnType<typeof setTimeout> | undefined;
	let controlsEl = $state<HTMLElement>();
	let navH = $state(0);
	// Controls overlay (and auto-hide) only for slides; scrolling content keeps them in flow.
	const overlay = $derived(fit === 'slide');

	const doc = () => document as unknown as FsDocument;

	function lockScroll(on: boolean) {
		document.documentElement.style.overflow = on ? 'hidden' : '';
	}

	async function enter() {
		if (!stageEl) return;
		if (fullscreenSupport(doc(), stageEl as unknown as FsElement) === 'native') {
			try {
				await requestFullscreen(stageEl as unknown as FsElement);
				mode = 'native';
				wake();
				return;
			} catch {
				// Refused (permissions policy, in-app browser): use the focus view instead.
			}
		}
		mode = 'focus';
		lockScroll(true);
		wake();
	}

	async function leave() {
		const was = mode;
		mode = 'off';
		lockScroll(false);
		clearTimeout(timer);
		if (was === 'native') {
			try {
				await exitFullscreen(doc());
			} catch {
				/* already out */
			}
		}
	}

	function toggle() {
		void (active ? leave() : enter());
	}

	function onFsChange() {
		if (mode === 'native' && currentFullscreenElement(doc()) !== stageEl) {
			mode = 'off';
			clearTimeout(timer);
		}
	}

	function onKeydown(e: KeyboardEvent) {
		if (!active) return;
		if (e.key === 'Escape' && mode === 'focus') void leave();
		wake();
	}

	function wake() {
		shown = true;
		clearTimeout(timer);
		if (!overlay) return;
		timer = setTimeout(() => {
			// Keep the controls while a keyboard user is on them.
			if (controlsEl && controlsEl.contains(document.activeElement)) return;
			shown = false;
		}, 3000);
	}

	// Moving between a slide and an exercise changes how the controls behave.
	$effect(() => {
		void overlay;
		if (active) wake();
	});

	let touch: { x: number; y: number } | null = null;
	function onTouchStart(e: TouchEvent) {
		touch = e.touches.length === 1 ? { x: e.touches[0].clientX, y: e.touches[0].clientY } : null;
		wake();
	}
	function onTouchEnd(e: TouchEvent) {
		if (!touch || !overlay || e.changedTouches.length === 0) return;
		const t = e.changedTouches[0];
		const dir = swipeDirection(t.clientX - touch.x, t.clientY - touch.y);
		touch = null;
		if (dir === 'next' && hasNext) onnext();
		else if (dir === 'prev' && hasPrev) onprev();
	}

	onMount(() => {
		document.addEventListener('fullscreenchange', onFsChange);
		document.addEventListener('webkitfullscreenchange', onFsChange);
		window.addEventListener('pagehide', teardown);
	});
	function teardown() {
		clearTimeout(timer);
		lockScroll(false);
		if (currentFullscreenElement(doc()) === stageEl) void exitFullscreen(doc()).catch(() => {});
	}
	onDestroy(() => {
		if (typeof document === 'undefined') return;
		document.removeEventListener('fullscreenchange', onFsChange);
		document.removeEventListener('webkitfullscreenchange', onFsChange);
		window.removeEventListener('pagehide', teardown);
		teardown();
	});
</script>

<svelte:window onkeydown={onKeydown} />

<div
	class="stage"
	class:fs={active}
	class:overlay={active && overlay}
	class:hidden={active && overlay && !shown}
	bind:this={stageEl}
	role="group"
	aria-label={t.stage.viewer}
	style:--stage-controls-h={active ? `${navH}px` : undefined}
	onpointermove={active ? wake : undefined}
	onpointerdown={active ? wake : undefined}
	ontouchstart={active ? onTouchStart : undefined}
	ontouchend={active ? onTouchEnd : undefined}
>
	{#if banner}<div class="banner-slot">{@render banner()}</div>{/if}

	<!-- One wrapper in every mode, so the content (and any unsaved exercise answers) is never remounted. -->
	<div class="body" bind:clientWidth={bodyW} bind:clientHeight={bodyH}>
		<div
			class="content"
			class:fit={active && overlay}
			class:heightfit={!active && overlay}
			class:scroll={active && !overlay}
			style:width={active && overlay ? `${box.width}px` : undefined}
			style:height={active && overlay ? `${box.height}px` : undefined}
		>
			{@render children()}
		</div>
	</div>

	{@render notice?.(active)}

	{#if active}
		<div class="controls" bind:this={controlsEl} onfocusin={wake}>
			<div class="top">
				<Button variant="secondary" onclick={toggle}>
					{#snippet icon()}<Icon name="minimize" />{/snippet}
					{t.stage.exitFullscreen}
				</Button>
			</div>
			<nav class="fsnav" bind:clientHeight={navH} aria-label={t.common.slides}>
				<Button variant="secondary" disabled={!hasPrev} onclick={onprev}>
					{#snippet icon()}<Icon name="arrow-left" />{/snippet}
					{t.stage.previous}
				</Button>
				<span class="pos t-label-m">{position}</span>
				<Button variant="secondary" disabled={!hasNext} onclick={onnext}>
					{t.stage.next}
					{#snippet icon()}<Icon name="arrow-right" />{/snippet}
				</Button>
			</nav>
		</div>
	{:else}
		<nav class="nav" aria-label={t.common.slides}>
			<Button variant="secondary" size="l" disabled={!hasPrev} onclick={onprev}>
				{#snippet icon()}<Icon name="arrow-left" />{/snippet}
				<span class="lbl">{t.stage.previous}</span>
			</Button>
			<span class="pos t-label-m">{position}</span>
			<Button variant="secondary" size="l" disabled={!hasNext} onclick={onnext}>
				<span class="lbl">{t.stage.next}</span>
				{#snippet icon()}<Icon name="arrow-right" />{/snippet}
			</Button>
		</nav>
		<div class="fsrow">
			<Button variant="ghost" onclick={toggle}>
				{#snippet icon()}<Icon name="maximize" />{/snippet}
				{t.stage.fullscreen}
			</Button>
		</div>
	{/if}
</div>

<style>
	.stage {
		display: flex;
		flex-direction: column;
		gap: var(--space-5);
	}
	/* A slide in the page: as wide as the column, but never taller than the space under the top bar
	   (--stage-reserve: top bar, page padding, controls and gaps), so Previous/Next stay in view. */
	.content.heightfit {
		width: 100%;
		max-width: max(360px, calc((100vh - var(--stage-reserve, 290px)) * 16 / 9));
		max-width: max(360px, calc((100dvh - var(--stage-reserve, 290px)) * 16 / 9));
		margin-inline: auto;
	}
	.nav {
		display: grid;
		grid-template-columns: auto 1fr auto;
		align-items: center;
		gap: var(--space-3);
	}
	.pos {
		text-align: center;
		color: var(--color-text-secondary);
	}
	.lbl {
		display: none;
	}
	.fsrow {
		display: flex;
		justify-content: center;
	}

	/* Fullscreen and focus view share one layout; native fullscreen just also fills the screen. */
	.stage.fs {
		position: fixed;
		inset: 0;
		z-index: 1000;
		gap: 0;
		height: 100vh;
		height: 100dvh;
		padding: env(safe-area-inset-top) env(safe-area-inset-right) env(safe-area-inset-bottom) env(safe-area-inset-left);
		background: var(--color-bg-stage, #000);
		color: var(--color-text-inverse);
		overflow: hidden;
	}
	.fs .body {
		position: relative;
		flex: 1;
		min-height: 0;
		display: grid;
		place-items: center;
	}
	.fs .content.fit {
		overflow: hidden;
	}
	.fs .fit :global(.frame) {
		border: 0;
		border-radius: 0;
	}
	.fs .banner-slot {
		flex-shrink: 0;
	}
	.fs .content.scroll {
		position: absolute;
		inset: 0;
		overflow-y: auto;
		box-sizing: border-box;
		padding: var(--space-5) max(var(--space-5), calc((100% - 1000px) / 2));
		background: var(--color-bg-page);
		color: var(--color-text-primary);
		-webkit-overflow-scrolling: touch;
	}

	/* Slides: controls float over the stage and fade out; exercises: controls sit in flow. */
	.controls {
		flex-shrink: 0;
		display: flex;
		flex-direction: column;
		background: var(--color-bg-stage, #000);
	}
	.top {
		display: flex;
		justify-content: flex-end;
		padding: var(--space-2) var(--space-3);
	}
	.fsnav {
		display: grid;
		grid-template-columns: auto 1fr auto;
		align-items: center;
		gap: var(--space-3);
		padding: var(--space-2) var(--space-3);
	}
	.fsnav .pos {
		color: var(--color-text-inverse);
	}
	.overlay .controls {
		position: absolute;
		inset: env(safe-area-inset-top) env(safe-area-inset-right) env(safe-area-inset-bottom) env(safe-area-inset-left);
		justify-content: space-between;
		background: transparent;
		pointer-events: none;
	}
	.overlay .top,
	.overlay .fsnav {
		pointer-events: auto;
		background: linear-gradient(to var(--fade, bottom), rgb(0 0 0 / 0.55), transparent);
	}
	.overlay .fsnav {
		--fade: top;
	}
	.overlay .top {
		--fade: bottom;
	}
	.overlay.hidden .controls {
		opacity: 0;
	}
	.overlay.hidden .controls:focus-within {
		opacity: 1;
	}
	.overlay.hidden .top,
	.overlay.hidden .fsnav {
		pointer-events: none;
	}
	@media (prefers-reduced-motion: no-preference) {
		.overlay .controls {
			transition: opacity 0.25s ease;
		}
	}
	@media (min-width: 900px) {
		.nav {
			grid-template-columns: auto auto auto;
			justify-content: center;
		}
		.lbl {
			display: inline;
		}
	}
</style>
