<script lang="ts">
	import { goto } from '$app/navigation';
	import { resolve } from '$app/paths';
	import { onMount } from 'svelte';
	import Badge from '#lib/components/Badge.svelte';
	import Button from '#lib/components/Button.svelte';
	import Icon from '#lib/components/Icon.svelte';
	import TopBar from '#lib/components/TopBar.svelte';
	import { handleSignedOut } from '#lib/course_guard.js';
	import { courseSubtitle, firstName, loadSession, sapi, signOut, type StudentMe } from '#lib/student.js';

	let me = $state<StudentMe | null>(null);
	let error = $state<string | null>(null);
	const session = loadSession();

	onMount(async () => {
		if (!session) {
			void goto(resolve('/') + '?add=1', { replaceState: true });
			return;
		}
		try {
			me = await sapi<StudentMe>('/student/me');
		} catch (err) {
			if (!handleSignedOut(err)) error = err instanceof Error ? err.message : 'Something went wrong.';
		}
	});

	const current = $derived(me?.courses.filter((c) => !c.archived) ?? []);
	// Archived courses grouped by school year, newest first (the API already sorts them).
	const archived = $derived.by(() => {
		const groups = new Map<string, NonNullable<typeof me>['courses']>();
		for (const c of me?.courses.filter((c) => c.archived) ?? []) groups.set(c.schoolYearId, [...(groups.get(c.schoolYearId) ?? []), c]);
		return [...groups];
	});
	const href = (id: string) => `${resolve('/course')}?id=${encodeURIComponent(id)}`;

	async function doSignOut() {
		await signOut();
		await goto(resolve('/'));
	}
</script>

<svelte:head><title>Your courses · SlideBuddy</title></svelte:head>

<TopBar name={firstName(me?.name || session?.name || '')} />
<main>
	<h1 class="t-h1">Your courses</h1>
	{#if error}
		<p class="err" role="alert">{error}</p>
	{:else if !me}
		<p class="muted" aria-busy="true">Loading…</p>
	{:else}
		{#if me.courses.length === 0}
			<p class="t-body-l muted">You are not on any course list yet. Ask your teacher whether your school address is on it.</p>
		{/if}
		{#each current as c (c.id)}
			{@render card(c)}
		{/each}
		{#each archived as [year, list] (year)}
			<h2 class="t-eyebrow muted">{year} · archived</h2>
			{#each list as c (c.id)}
				{@render card(c)}
			{/each}
		{/each}
		<Button variant="secondary" size="l" block href={resolve('/') + '?add=1'}>Add a course code</Button>
		<p class="t-body-s muted">Signed in as {me.email} on this device.</p>
		<Button variant="ghost" block onclick={doSignOut}>Sign out</Button>
	{/if}
</main>

{#snippet card(c: StudentMe['courses'][number])}
	<a class="card" href={href(c.id)}>
		<span class="txt">
			<span class="t-label-l ttl">{c.name}</span>
			<span class="t-body-s muted">{courseSubtitle(c)}</span>
		</span>
		{#if c.live}<Badge tone="live" dot>Live</Badge>{/if}
		<Icon name="arrow-right" />
	</a>
{/snippet}

<style>
	main {
		display: flex;
		flex-direction: column;
		gap: var(--space-4);
		max-width: 520px;
		margin: 0 auto;
		padding: 0 var(--space-5) var(--space-8);
	}
	h1 {
		margin: 0 0 var(--space-2);
	}
	h2 {
		margin: var(--space-3) 0 0;
	}
	.muted {
		margin: 0;
		color: var(--color-text-muted);
	}
	.err {
		color: var(--color-text-incorrect);
	}
	.card {
		display: flex;
		align-items: center;
		gap: var(--space-3);
		padding: var(--space-5);
		border: var(--border-width-thin) solid var(--color-border-default);
		border-radius: var(--radius-lg);
		background: var(--color-bg-surface);
		color: inherit;
		text-decoration: none;
	}
	.txt {
		display: flex;
		flex: 1;
		flex-direction: column;
		gap: 2px;
		min-width: 0;
	}
	.ttl {
		font-family: var(--font-mono);
	}
</style>
