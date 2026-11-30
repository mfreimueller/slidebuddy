<script lang="ts">
	import { onMount } from 'svelte';
	import { api, ApiError } from '#lib/api.js';
	import { errorText, t } from '#lib/i18n/index.svelte.js';
	import { groupRequests, requestAge } from '#lib/nameRequests.js';
	import { createPoller } from '#lib/poller.js';
	import type { NameSigninRequest, NameSigninRequestsResponse } from '#lib/types.js';
	import Badge from '../Badge.svelte';
	import Button from '../Button.svelte';

	interface Props {
		courseId: string;
		/** Called after a request was approved (the students list may have changed). */
		onapproved?: () => void;
	}
	let { courseId, onapproved }: Props = $props();

	let requests = $state<NameSigninRequest[]>([]);
	let now = $state(Date.now());
	let pollFailed = $state(false);
	let notice = $state<string | null>(null);
	let error = $state<string | null>(null);
	let busy = $state(false);

	const base = $derived(`/courses/${encodeURIComponent(courseId)}/name-signin/requests`);
	const groups = $derived(groupRequests(requests));

	async function load() {
		try {
			requests = (await api<NameSigninRequestsResponse>(base)).requests;
			pollFailed = false;
		} catch {
			// Keep the last list; the next poll tries again.
			pollFailed = true;
		}
		now = Date.now();
	}

	const poller = createPoller({
		run: load,
		intervalMs: 3000,
		active: () => typeof document === 'undefined' || document.visibilityState === 'visible'
	});

	onMount(() => {
		poller.start();
		const onVisible = () => document.visibilityState === 'visible' && poller.refresh();
		document.addEventListener('visibilitychange', onVisible);
		const clock = setInterval(() => (now = Date.now()), 1000);
		return () => {
			poller.stop();
			document.removeEventListener('visibilitychange', onVisible);
			clearInterval(clock);
		};
	});

	/** 409 (already decided) and 404 only mean the list was out of date. */
	const stale = (e: unknown) => e instanceof ApiError && (e.status === 409 || e.status === 404);

	async function act(ids: number[], action: 'approve' | 'decline') {
		busy = true;
		error = null;
		notice = null;
		let approved = false;
		try {
			for (const id of ids) {
				try {
					await api(`${base}/${id}/${action}`, { method: 'POST', body: {} });
					if (action === 'approve') approved = true;
				} catch (e) {
					if (!stale(e)) throw e;
					notice = t.nameSignin.alreadyDecided;
				}
			}
		} catch (e) {
			error = errorText(e, t.nameSignin.actionFailed);
		} finally {
			busy = false;
		}
		poller.refresh();
		if (approved) onapproved?.();
	}
</script>

<div class="requests">
	<h3 class="t-label-m">{t.nameSignin.requestsTitle}</h3>
	<p class="t-body-s muted" aria-live="polite">{requests.length === 0 ? t.nameSignin.none : t.nameSignin.count(requests.length)}</p>
	{#if requests.length > 0}<p class="t-body-s muted">{t.nameSignin.compareHint}</p>{/if}
	{#if pollFailed}<p class="t-body-s muted">{t.nameSignin.pollFailed}</p>{/if}
	{#if notice}<p class="t-body-s notice" role="status">{notice}</p>{/if}
	{#if error}<p class="t-body-s err" role="alert">{error}</p>{/if}

	{#each groups as g (g.email.toLowerCase())}
		<div class="group" class:multi={g.requests.length > 1}>
			<p class="t-label-m name">{g.name}</p>
			{#if g.requests.length > 1}
				<p class="t-body-s warn" role="note">
					<Badge tone="partial">{t.nameSignin.devices(g.requests.length)}</Badge>
					{t.nameSignin.deviceWarning(g.requests.length)}
				</p>
			{/if}
			<ul>
				{#each g.requests as r (r.id)}
					<li>
						<span class="code t-code-l" aria-label={t.nameSignin.numberAria(r.confirmCode)}>{r.confirmCode}</span>
						<span class="t-body-s muted age">{requestAge(r.createdAt, now)}</span>
						<span class="btns">
							<Button disabled={busy} onclick={() => act([r.id], 'approve')}>{t.nameSignin.approve}</Button>
							<Button variant="ghost" disabled={busy} onclick={() => act([r.id], 'decline')}>{t.nameSignin.decline}</Button>
						</span>
					</li>
				{/each}
			</ul>
			{#if g.requests.length > 1}
				<Button variant="danger" disabled={busy} onclick={() => act(g.requests.map((r) => r.id), 'decline')}>
					{t.nameSignin.declineAll}
				</Button>
			{/if}
		</div>
	{/each}
</div>

<style>
	.requests {
		display: flex;
		flex-direction: column;
		gap: var(--space-2);
		align-self: stretch;
	}
	h3,
	p {
		margin: 0;
	}
	.muted {
		color: var(--color-text-muted);
	}
	.err {
		color: var(--color-text-danger);
	}
	.notice {
		color: var(--color-text-muted);
	}
	.group {
		display: flex;
		flex-direction: column;
		align-items: flex-start;
		gap: var(--space-2);
		padding: var(--space-3);
		border: var(--border-width-thin) solid var(--color-border-default);
		border-radius: var(--radius-md);
	}
	.group.multi {
		border-color: var(--color-border-strong);
	}
	.warn {
		display: flex;
		flex-wrap: wrap;
		align-items: center;
		gap: var(--space-2);
	}
	ul {
		display: flex;
		flex-direction: column;
		align-self: stretch;
		gap: var(--space-2);
		margin: 0;
		padding: 0;
		list-style: none;
	}
	li {
		display: flex;
		flex-wrap: wrap;
		align-items: center;
		gap: var(--space-3);
	}
	.code {
		font-variant-numeric: tabular-nums;
	}
	.age {
		flex: 1;
	}
	.btns {
		display: flex;
		gap: var(--space-2);
	}
</style>
