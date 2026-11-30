<script lang="ts">
	import { page } from '$app/state';
	import QRCode from 'qrcode';
	import { onMount } from 'svelte';
	import { formatCode, joinLink, studentHost } from '#lib/codes.js';
	import Avatar from '#lib/components/Avatar.svelte';
	import Icon from '#lib/components/Icon.svelte';
	import { t } from '#lib/i18n/index.svelte.js';
	import StageSlide from '#lib/components/StageSlide.svelte';
	import { LivePresentation } from '#lib/presentation.svelte.js';
	import { onlineCount, onlyOpenExercises, visibilityHint } from '#lib/presenting.js';

	const live = new LivePresentation(Number(page.params.id));
	const ps = $derived(live.state);
	const deck = $derived(live.deck);

	const MAX_AVATARS = 8;
	// Initials only: names never appear in this window.
	const onlinePeople = $derived((ps?.participants ?? []).filter((p) => p.online && !p.kicked));
	const online = $derived(onlineCount(ps?.participants ?? []));
	const shownAvatars = $derived(onlinePeople.slice(0, MAX_AVATARS));
	const extra = $derived(Math.max(0, onlinePeople.length - MAX_AVATARS));

	const slide = $derived(live.slide);
	const kind = $derived(deck?.slides[slide - 1]?.kind);
	const sourceSlide = $derived(kind === 'dashboard' ? slide - 1 : slide);
	const run = $derived(live.run(sourceSlide));

	let qr = $state('');
	$effect(() => {
		if (!ps) return;
		QRCode.toDataURL(joinLink(ps.liveCode), { margin: 0, width: 480, errorCorrectionLevel: 'M' })
			.then((url) => (qr = url))
			.catch(() => (qr = ''));
	});

	onMount(() => live.start());

	let fullscreen = $state(false);
	function toggleFullscreen() {
		if (document.fullscreenElement) void document.exitFullscreen();
		else void document.documentElement.requestFullscreen?.().catch(() => {});
	}

	function onKey(e: KeyboardEvent) {
		if (e.ctrlKey || e.metaKey || e.altKey) return;
		const t = e.target as HTMLElement | null;
		if (t && (t.tagName === 'INPUT' || t.tagName === 'TEXTAREA')) return;
		switch (e.key) {
			case 'ArrowRight':
			case 'PageDown':
				void live.next();
				break;
			case ' ':
				// A focused button would also activate on Space.
				if (t?.tagName === 'BUTTON') return;
				void live.next();
				break;
			case 'ArrowLeft':
			case 'PageUp':
				void live.previous();
				break;
			case 'f':
			case 'F':
				toggleFullscreen();
				break;
			default:
				return;
		}
		e.preventDefault();
	}

	async function closeAndShowResults() {
		await live.closeExercise(slide);
		await live.goto(slide + 1);
	}

	// One context action at a time, chosen by what the teacher most likely needs next.
	const action = $derived.by(() => {
		if (!ps) return null;
		if (kind === 'exercise') {
			if (!run) return { label: t.present.startExercise, primary: true, run: () => live.startExercise(slide) };
			if (run.phase === 'open') return { label: t.present.closeAndShow, primary: false, run: closeAndShowResults };
			return null;
		}
		if (kind === 'dashboard' && run) {
			// Nothing to reveal when every exercise on the slide is open (the backend answers 409).
			if (onlyOpenExercises(deck?.slides[sourceSlide - 1]?.exercises ?? [])) return null;
			if (run.phase === 'closed') return { label: t.present.reveal, primary: false, run: () => live.revealExercise(sourceSlide) };
			if (run.phase === 'revealed') return { label: t.present.revealed, primary: false, done: true, run: () => Promise.resolve() };
		}
		return null;
	});
</script>

<svelte:head><title>{t.common.pageTitle(ps?.title ?? t.present.fallbackTitle)}</title></svelte:head>
<svelte:window onkeydown={onKey} onfullscreenchange={() => (fullscreen = !!document.fullscreenElement)} />

<div class="presenter">
	<header>
		<div class="brand">
			<span class="logo" aria-hidden="true"><Icon name="play" size={12} /></span>
			<h1>{ps?.title ?? ''}</h1>
		</div>
		<div class="presence">
			{#if onlinePeople.length}
				<ul class="avatars" aria-label={t.present.avatars}>
					{#each shownAvatars as p (p.id)}<li><Avatar initials={p.initials} size={28} /></li>{/each}
					{#if extra}<li><Avatar initials="+{extra}" size={28} /></li>{/if}
				</ul>
			{/if}
			<span class="online">{t.present.online(online)}</span>
			{#if ps}
				{#if ps.course}
					<span class="chip">{t.present.joinPrefix} <strong>{ps.course.name}</strong></span>
				{:else}
					<span class="chip">
						{#if ps.joinLocked}{t.present.joiningClosed}{:else}{studentHost()} <strong>{formatCode(ps.liveCode)}</strong>{/if}
					</span>
				{/if}
			{/if}
		</div>
	</header>

	<main class="stage">
		{#if deck && ps}
			<div class="frame">
				<StageSlide {deck} state={ps} {slide}>
					{#snippet overlay()}
						{#if slide === 1}
							{#if ps.course}
								<div class="join course">
									<p class="join-title">{t.present.joinLesson}</p>
									<p class="join-course">{t.present.joinPrefix} <strong>{ps.course.name}</strong></p>
									<p class="join-host">{studentHost()}</p>
								</div>
							{:else}
								<div class="join">
									{#if ps.joinLocked}
										<p class="join-title">{t.present.joiningClosed}</p>
									{:else}
										<p class="join-title">{t.present.joinPresentation}</p>
										{#if qr}<img src={qr} alt={t.present.qrAlt(joinLink(ps.liveCode))} width="240" height="240" />{/if}
										<p class="join-code">{formatCode(ps.liveCode)}</p>
										<p class="join-host">{t.present.orGoTo(studentHost())}</p>
									{/if}
								</div>
							{/if}
						{/if}
					{/snippet}
				</StageSlide>
			</div>
		{:else if live.error}
			<p class="status" role="alert">{live.error}</p>
		{:else}
			<p class="status">{t.common.loading}</p>
		{/if}
	</main>

	<footer>
		<div class="left">
			<span class="pos">{slide} / {ps?.slideCount ?? '–'}</span>
			{#if ps}
				<span class="hint"><Icon name="lock" size={16} />{visibilityHint(ps, kind)}</span>
			{/if}
			{#if live.error && ps}<span class="warn" role="alert">{live.error}</span>{/if}
		</div>
		<div class="right">
			{#if action}
				<button class="btn" class:primary={action.primary} class:done={'done' in action} disabled={live.busy || 'done' in action} onclick={action.run}>
					{action.label}{#if 'done' in action}&nbsp;<Icon name="check" size={16} />{/if}
				</button>
			{/if}
			<button class="btn" disabled={live.busy || slide <= 1} onclick={live.previous}>{t.present.back}</button>
			<button class="btn" disabled={live.busy || !ps || slide >= ps.slideCount} onclick={live.next}>{t.present.next}</button>
			<button class="btn icon" onclick={toggleFullscreen} aria-label={fullscreen ? t.present.fullscreenLeave : t.present.fullscreen} title={t.present.fullscreen}>
				<Icon name="maximize" size={18} />
			</button>
		</div>
	</footer>
</div>

<style>
	.presenter {
		display: grid;
		grid-template-rows: auto minmax(0, 1fr) auto;
		height: 100vh;
		background: var(--color-bg-stage);
		color: var(--color-text-inverse);
	}
	header,
	footer {
		display: flex;
		align-items: center;
		justify-content: space-between;
		gap: var(--space-4);
		padding: 18px 28px;
	}
	.brand {
		display: flex;
		align-items: center;
		gap: 12px;
		min-width: 0;
	}
	.logo {
		display: grid;
		place-items: center;
		width: 24px;
		height: 24px;
		border-radius: 7px;
		background: var(--color-bg-primary);
	}
	h1 {
		overflow: hidden;
		font: 700 15px/20px var(--font-sans);
		text-overflow: ellipsis;
		white-space: nowrap;
	}
	.presence {
		display: flex;
		align-items: center;
		gap: 14px;
	}
	.avatars {
		display: flex;
		gap: 4px;
		margin: 0;
		padding: 0;
		list-style: none;
	}
	.avatars :global(.avatar) {
		background: var(--color-bg-selected);
		color: var(--color-text-info);
	}
	.online {
		font: 700 13px/16px var(--font-sans);
	}
	.chip {
		padding: 8px 14px;
		border-radius: var(--radius-md);
		background: var(--color-bg-surface);
		color: var(--color-text-primary);
		font: 400 13px/16px var(--font-sans);
	}
	.chip strong {
		margin-left: 6px;
		font: 700 15px/16px var(--font-mono);
	}
	.stage {
		display: grid;
		place-items: center;
		min-height: 0;
		container-type: size;
	}
	.frame {
		/* The largest 16:9 box that fits the window. */
		width: min(100cqw - 56px, (100cqh - 8px) * 16 / 9);
		box-shadow: 0 8px 40px rgb(0 0 0 / 0.35);
	}
	.status {
		color: var(--color-text-subtle);
		font: 500 18px/24px var(--font-sans);
	}
	.join {
		position: absolute;
		top: 50%;
		right: 56px;
		display: flex;
		flex-direction: column;
		align-items: center;
		gap: 14px;
		width: 340px;
		padding: 28px 28px 24px;
		border-radius: 28px;
		background: #fff;
		color: var(--color-text-primary);
		transform: translateY(-50%);
	}
	.join-title {
		margin: 0;
		font: 700 22px/28px var(--font-sans);
	}
	.join img {
		padding: 14px;
		border: 2px solid var(--color-text-primary);
		border-radius: 18px;
		image-rendering: pixelated;
	}
	.join-code {
		margin: 0;
		font: 700 52px/56px var(--font-mono);
		letter-spacing: 0.04em;
	}
	.join-course {
		margin: 0;
		font: 400 22px/30px var(--font-sans);
		text-align: center;
	}
	.join-host {
		margin: 0;
		color: var(--color-text-muted);
		font: 400 18px/24px var(--font-sans);
	}
	footer .left,
	footer .right {
		display: flex;
		align-items: center;
		gap: 14px;
	}
	.pos {
		font: 700 14px/18px var(--font-mono);
	}
	.hint {
		display: inline-flex;
		align-items: center;
		gap: 8px;
		color: #d5d8e8;
		font: 400 13px/18px var(--font-sans);
	}
	.warn {
		color: #ffb48a;
		font-size: 13px;
	}
	.btn {
		display: inline-flex;
		align-items: center;
		min-height: 40px;
		padding: 0 18px;
		border: var(--border-width-default) solid var(--color-border-strong);
		border-radius: var(--radius-md);
		background: var(--color-bg-surface);
		color: var(--color-text-primary);
		font: 700 15px/20px var(--font-sans);
		cursor: pointer;
	}
	.btn.primary {
		border-color: transparent;
		background: var(--color-bg-primary);
		color: #fff;
	}
	.btn.primary:hover:not(:disabled) {
		background: var(--color-bg-primary-hover);
	}
	.btn.icon {
		padding: 0 10px;
		background: transparent;
		border-color: #3a4060;
		color: #fff;
	}
	.btn.done:disabled {
		opacity: 1;
		color: var(--color-text-correct);
		cursor: default;
	}
	.btn:disabled {
		opacity: 0.55;
		cursor: not-allowed;
	}
</style>
