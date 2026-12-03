<script lang="ts">
	import { onMount } from 'svelte';
	import { api } from '#lib/api.js';
	import { clockTime, countdown } from '#lib/courses.js';
	import { errorText, t } from '#lib/i18n/index.svelte.js';
	import type { CourseDetailResponse, NameSigninResponse } from '#lib/types.js';
	import Button from '../Button.svelte';
	import NameSigninRequests from './NameSigninRequests.svelte';

	interface Props {
		courseId: string;
		/** End of the open window, or null when closed. Leave undefined to load it from the course. */
		until?: string | null;
		/** Must the teacher approve each sign-in? Loaded with `until` when that is undefined. */
		approval?: boolean;
		/** Archived courses cannot open it; the toggle is hidden. Loaded with `until` when undefined. */
		archived?: boolean;
		/** No separator line above, for use inside a card of its own. */
		plain?: boolean;
		/** Called after a request was approved (the students list may have changed). */
		onapproved?: () => void;
	}
	let { courseId, until = $bindable(), approval = $bindable(false), archived = $bindable(false), plain = false, onapproved }: Props = $props();

	let now = $state(Date.now());
	let busy = $state(false);
	let error = $state<string | null>(null);

	const base = $derived(`/courses/${encodeURIComponent(courseId)}`);
	const open = $derived(until != null && new Date(until).getTime() > now);

	onMount(() => {
		if (until === undefined) {
			void api<CourseDetailResponse>(base).then(
				(c) => {
					until = c.nameSigninUntil;
					approval = c.nameSigninApproval;
					archived = c.schoolYear.archived;
				},
				() => (until = null)
			);
		}
		const timer = setInterval(() => (now = Date.now()), 1000);
		return () => clearInterval(timer);
	});

	async function start() {
		busy = true;
		error = null;
		try {
			until = (await api<NameSigninResponse>(`${base}/name-signin`, { method: 'POST', body: { minutes: 15 } })).until;
			now = Date.now();
		} catch (e) {
			error = errorText(e, t.nameSignin.openFailed);
		} finally {
			busy = false;
		}
	}

	async function setApproval(required: boolean) {
		const before = approval;
		approval = required;
		error = null;
		try {
			await api(`${base}/name-signin/approval`, { method: 'PUT', body: { required } });
		} catch (e) {
			approval = before;
			error = errorText(e, t.nameSignin.approvalFailed);
		}
	}

	async function stop() {
		busy = true;
		error = null;
		try {
			await api(`${base}/name-signin`, { method: 'DELETE' });
			until = null;
		} catch (e) {
			error = errorText(e, t.nameSignin.closeFailed);
		} finally {
			busy = false;
		}
	}
</script>

{#if !archived && until !== undefined}
	<div class="box" class:plain>
		{#if open && until}
			<p class="t-label-m">
				{t.nameSignin.openUntil(clockTime(until))}
				<span class="left" aria-hidden="true">· {countdown(until, now)}</span>
			</p>
			<Button variant="secondary" loading={busy} onclick={stop}>{t.nameSignin.stop}</Button>
		{:else}
			<Button variant="secondary" loading={busy} onclick={start}>{t.nameSignin.allow}</Button>
		{/if}
		<p class="t-body-s muted">{t.nameSignin.hint}</p>
		<label class="check t-body-s">
			<input type="checkbox" checked={approval} onchange={(ev) => setApproval(ev.currentTarget.checked)} />
			{t.nameSignin.approval}
		</label>
		<p class="t-body-s muted">{t.nameSignin.approvalHint}</p>
		{#if error}<p class="t-body-s err" role="alert">{error}</p>{/if}
		{#if open && approval}<NameSigninRequests {courseId} {onapproved} />{/if}
	</div>
{/if}

<style>
	.box {
		display: flex;
		flex-direction: column;
		align-items: flex-start;
		gap: var(--space-2);
		padding-top: var(--space-3);
		border-top: var(--border-width-thin) solid var(--color-border-default);
	}
	.box.plain {
		padding-top: 0;
		border-top: 0;
	}
	.left {
		font-variant-numeric: tabular-nums;
		color: var(--color-text-muted);
	}
	.check {
		display: inline-flex;
		align-items: center;
		gap: var(--space-2);
	}
	.muted {
		margin: 0;
		color: var(--color-text-muted);
	}
	.err {
		margin: 0;
		color: var(--color-text-danger);
	}
</style>
