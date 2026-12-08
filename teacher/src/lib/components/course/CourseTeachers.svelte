<script lang="ts">
	import { goto } from '$app/navigation';
	import { api } from '#lib/api.js';
	import { auth } from '#lib/auth.svelte.js';
	import { canRemoveTeacher, isSelf, sortTeachers } from '#lib/courses.js';
	import { errorText, t } from '#lib/i18n/index.svelte.js';
	import type { CourseTeacher } from '#lib/types.js';
	import Badge from '../Badge.svelte';
	import Button from '../Button.svelte';
	import ConfirmDialog from '../ConfirmDialog.svelte';
	import TextField from '../TextField.svelte';

	interface Props {
		courseId: string;
		courseName: string;
		/** Archived school year: the list is read-only. */
		archived: boolean;
	}
	let { courseId, courseName, archived }: Props = $props();

	let teachers = $state<CourseTeacher[]>([]);
	let loaded = $state(false);
	let loadError = $state<string | null>(null);
	let email = $state('');
	let emailError = $state<string | null>(null);
	let error = $state<string | null>(null);
	let busy = $state<string | null>(null);
	let leaveOpen = $state(false);
	let leaveError = $state<string | null>(null);

	const base = $derived(`/courses/${encodeURIComponent(courseId)}/teachers`);
	const sorted = $derived(sortTeachers(teachers));
	const myEmail = $derived(auth.teacher?.email);

	$effect(() => {
		void courseId;
		teachers = [];
		loaded = false;
		void load();
	});

	async function load() {
		try {
			teachers = await api<CourseTeacher[]>(base);
			loadError = null;
		} catch (e) {
			loadError = errorText(e, t.courses.teachers.loadFailed);
		} finally {
			loaded = true;
		}
	}

	async function invite(e: SubmitEvent) {
		e.preventDefault();
		const value = email.trim();
		if (value === '') {
			emailError = t.courses.teachers.emailRequired;
			return;
		}
		emailError = null;
		error = null;
		busy = 'invite';
		try {
			const added = await api<CourseTeacher>(base, { method: 'POST', body: { email: value } });
			teachers = [...teachers, added];
			email = '';
		} catch (err) {
			emailError = errorText(err, t.courses.teachers.inviteFailed);
		} finally {
			busy = null;
		}
	}

	async function remove(teacher: CourseTeacher) {
		busy = teacher.email;
		error = null;
		try {
			await api(`${base}/${encodeURIComponent(teacher.email)}`, { method: 'DELETE' });
			teachers = teachers.filter((x) => x.email !== teacher.email);
		} catch (err) {
			error = errorText(err, t.courses.teachers.removeFailed);
		} finally {
			busy = null;
		}
	}

	async function leave() {
		if (!myEmail) return;
		busy = myEmail;
		leaveError = null;
		try {
			await api(`${base}/${encodeURIComponent(myEmail)}`, { method: 'DELETE' });
			leaveOpen = false;
			// The course is no longer one of mine.
			await goto('/courses');
		} catch (err) {
			leaveError = errorText(err, t.courses.teachers.leaveFailed);
		} finally {
			busy = null;
		}
	}
</script>

<section class="teachers" aria-labelledby="teachers-h">
	<h2 class="t-h3" id="teachers-h">{t.courses.teachers.tab}</h2>
	<p class="t-body-m muted">{archived ? t.courses.teachers.archivedNote : t.courses.teachers.intro}</p>

	{#if loadError}
		<p class="t-body-s error" role="alert">{loadError}</p>
	{:else if !loaded}
		<p class="t-body-m muted">{t.common.loading}</p>
	{:else}
		<ul class="list" aria-label={t.courses.teachers.listLabel}>
			{#each sorted as teacher (teacher.email)}
				{@const self = isSelf(teacher, myEmail)}
				<li>
					<div class="who">
						<span class="t-label-m">{teacher.name ?? teacher.email}{#if self} <span class="muted">({t.courses.teachers.you})</span>{/if}</span>
						{#if teacher.name}<span class="t-body-s muted">{teacher.email}</span>{/if}
					</div>
					<Badge tone={teacher.source === 'roster' ? 'neutral' : 'info'}>
						{teacher.source === 'roster' ? t.courses.teachers.fromRoster : t.courses.teachers.invited}
					</Badge>
					{#if canRemoveTeacher(teacher, archived)}
						{#if self}
							<Button variant="ghost" onclick={() => { leaveError = null; leaveOpen = true; }}>{t.courses.teachers.leave}</Button>
						{:else}
							<Button variant="ghost" ariaLabel={t.courses.teachers.removeAria(teacher.name ?? teacher.email)} loading={busy === teacher.email} onclick={() => remove(teacher)}>
								{t.courses.teachers.remove}
							</Button>
						{/if}
					{/if}
				</li>
			{/each}
		</ul>
		{#if error}<p class="t-body-s error" role="alert">{error}</p>{/if}

		{#if !archived}
			<form onsubmit={invite}>
				<TextField label={t.courses.teachers.inviteLabel} type="email" placeholder={t.courses.teachers.invitePlaceholder} bind:value={email} error={emailError} />
				<Button type="submit" loading={busy === 'invite'}>{t.courses.teachers.invite}</Button>
			</form>
		{/if}
	{/if}
</section>

<ConfirmDialog
	bind:open={leaveOpen}
	title={t.courses.teachers.leaveTitle}
	text={t.courses.teachers.leaveText(courseName)}
	confirm={t.courses.teachers.leaveConfirm}
	danger
	busy={busy === myEmail}
	error={leaveError}
	onconfirm={leave}
/>

<style>
	.teachers {
		display: flex;
		flex-direction: column;
		gap: var(--space-4);
	}
	.muted {
		color: var(--color-text-muted);
	}
	.error {
		color: var(--color-text-danger);
	}
	.list {
		display: flex;
		flex-direction: column;
		margin: 0;
		padding: 0;
		list-style: none;
		border: var(--border-width-thin) solid var(--color-border-default);
		border-radius: var(--radius-lg);
		background: var(--color-bg-surface);
	}
	.list li {
		display: flex;
		align-items: center;
		gap: var(--space-3);
		padding: var(--space-3) var(--space-5);
	}
	.list li + li {
		border-top: var(--border-width-thin) solid var(--color-border-default);
	}
	.who {
		display: flex;
		flex: 1;
		flex-direction: column;
		min-width: 0;
		overflow-wrap: anywhere;
	}
	form {
		display: flex;
		align-items: flex-end;
		gap: var(--space-3);
		max-width: 520px;
	}
	form :global(.field) {
		flex: 1;
	}
</style>
