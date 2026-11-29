<script lang="ts">
	import { onMount } from 'svelte';
	import { api, ApiError } from '#lib/api.js';
	import { clockTime, countdown } from '#lib/courses.js';
	import type { CourseDetailResponse, NameSigninResponse } from '#lib/types.js';
	import Button from '../Button.svelte';

	interface Props {
		courseId: string;
		/** End of the open window, or null when closed. Leave undefined to load it from the course. */
		until?: string | null;
		/** Archived courses cannot open it; the toggle is hidden. Loaded with `until` when undefined. */
		archived?: boolean;
	}
	let { courseId, until = $bindable(), archived = $bindable(false) }: Props = $props();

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
			error = e instanceof ApiError ? e.message : 'Could not open sign-in by name.';
		} finally {
			busy = false;
		}
	}

	async function stop() {
		busy = true;
		error = null;
		try {
			await api(`${base}/name-signin`, { method: 'DELETE' });
			until = null;
		} catch (e) {
			error = e instanceof ApiError ? e.message : 'Could not close sign-in by name.';
		} finally {
			busy = false;
		}
	}
</script>

{#if !archived && until !== undefined}
	<div class="box">
		{#if open && until}
			<p class="t-label-m">
				Sign-in by name open until {clockTime(until)}
				<span class="left" aria-hidden="true">· {countdown(until, now)}</span>
			</p>
			<Button variant="secondary" loading={busy} onclick={stop}>Stop</Button>
		{:else}
			<Button variant="secondary" loading={busy} onclick={start}>Allow sign-in by name</Button>
		{/if}
		<p class="t-body-s muted">Students without the mail can pick their name from the list. Each name can be taken once.</p>
		{#if error}<p class="t-body-s err" role="alert">{error}</p>{/if}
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
	.left {
		font-variant-numeric: tabular-nums;
		color: var(--color-text-muted);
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
