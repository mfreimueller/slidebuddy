<script lang="ts">
	import { api } from '#lib/api.js';
	import { accessOf, relativeTime, studentSummary } from '#lib/courses.js';
	import { errorText, t } from '#lib/i18n/index.svelte.js';
	import type { CourseStudentState } from '#lib/types.js';
	import Badge from '../Badge.svelte';
	import Button from '../Button.svelte';
	import Dialog from '../Dialog.svelte';

	interface Props {
		courseId: string;
		students: CourseStudentState[];
		/** Presentations held in the course. */
		lessonCount: number;
		/** Called after a revoke/restore so the page reloads the course. */
		onchange: () => Promise<void>;
	}
	let { courseId, students, lessonCount, onchange }: Props = $props();

	let confirming = $state<CourseStudentState | null>(null);
	let confirmOpen = $state(false);
	let signingOut = $state<CourseStudentState | null>(null);
	let signOutOpen = $state(false);
	let busy = $state<string | null>(null);
	let error = $state<string | null>(null);

	const url = (s: CourseStudentState, action: 'revoke' | 'restore') =>
		`/courses/${encodeURIComponent(courseId)}/students/${encodeURIComponent(s.email)}/${action}`;

	async function signOut(s: CourseStudentState) {
		busy = s.email;
		error = null;
		try {
			await api(`/courses/${encodeURIComponent(courseId)}/students/${encodeURIComponent(s.email)}/sign-out`, { method: 'POST', body: {} });
			signOutOpen = false;
			await onchange();
		} catch (e) {
			signOutOpen = false;
			error = errorText(e, t.students.signOutFailed);
		} finally {
			busy = null;
		}
	}

	async function run(s: CourseStudentState, action: 'revoke' | 'restore') {
		busy = s.email;
		error = null;
		try {
			await api(url(s, action), { method: 'POST', body: {} });
			confirmOpen = false;
			await onchange();
		} catch (e) {
			confirmOpen = false;
			error = errorText(e, action === 'revoke' ? t.students.revokeFailed : t.students.restoreFailed);
		} finally {
			busy = null;
		}
	}
</script>

<p class="t-body-m muted">{studentSummary(students)}</p>
{#if error}<p class="t-body-m notice" role="alert">{error}</p>{/if}

{#if students.length === 0}
	<p class="t-body-m empty">{t.students.empty}</p>
{:else}
	<div class="table-wrap">
		<table>
			<thead>
				<tr><th>{t.students.student}</th><th>{t.students.access}</th><th>{t.students.lastSeen}</th><th>{t.students.participation}</th><th><span class="sr-only">{t.students.actions}</span></th></tr>
			</thead>
			<tbody>
				{#each students as s (s.email)}
					{@const access = accessOf(s)}
					<tr>
						<td>
							<strong class="t-label-m">{s.name}</strong>
							<span class="t-body-s muted">{s.email}</span>
						</td>
						<td>
							{#if access === 'revoked'}<Badge tone="incorrect">{t.students.revoked}</Badge>
							{:else if access === 'signed-in'}<Badge tone="correct">{t.students.signedIn}</Badge>
								{#if s.signInMethod === 'name'}<span class="t-body-s muted by">{t.students.byName}</span>{/if}
							{:else}<Badge>{t.students.never}</Badge>{/if}
						</td>
						<td class="t-body-s muted">{s.lastSeenAt ? relativeTime(s.lastSeenAt) : '—'}</td>
						<td class="t-body-s">{t.students.attended(s.attended, lessonCount)}</td>
						<td class="act">
							{#if access === 'revoked'}
								<Button variant="secondary" loading={busy === s.email} onclick={() => run(s, 'restore')}>{t.students.restore}</Button>
							{:else}
								{#if access === 'signed-in'}
									<Button
										variant="ghost"
										onclick={() => {
											signingOut = s;
											signOutOpen = true;
										}}
									>
										{t.students.signOut}
									</Button>
								{/if}
								<Button
									variant="ghost"
									onclick={() => {
										confirming = s;
										confirmOpen = true;
									}}
								>
									{t.students.revoke}
								</Button>
							{/if}
						</td>
					</tr>
				{/each}
			</tbody>
		</table>
	</div>
{/if}

<Dialog bind:open={signOutOpen} title={t.students.signOutTitle} width={460}>
	{#if signingOut}
		<p class="t-body-m">
			<strong>{signingOut.name}</strong> {t.students.signOutAfter}
		</p>
		<div class="dialog-actions">
			<Button variant="ghost" onclick={() => (signOutOpen = false)}>{t.common.cancel}</Button>
			<Button variant="danger" loading={busy === signingOut.email} onclick={() => signingOut && signOut(signingOut)}>
				{t.students.signOutConfirm}
			</Button>
		</div>
	{/if}
</Dialog>

<Dialog bind:open={confirmOpen} title={t.students.revokeTitle} width={460}>
	{#if confirming}
		<p class="t-body-m">
			<strong>{confirming.name}</strong> {t.students.revokeAfter}
		</p>
		<div class="dialog-actions">
			<Button variant="ghost" onclick={() => (confirmOpen = false)}>{t.common.cancel}</Button>
			<Button variant="danger" loading={busy === confirming.email} onclick={() => confirming && run(confirming, 'revoke')}>
				{t.students.revokeConfirm}
			</Button>
		</div>
	{/if}
</Dialog>

<style>
	.muted {
		color: var(--color-text-muted);
	}
	.notice {
		margin: var(--space-3) 0;
		padding: var(--space-3) var(--space-4);
		border-radius: var(--radius-md);
		background: var(--color-bg-incorrect);
		color: var(--color-text-danger);
	}
	.table-wrap {
		margin-top: var(--space-4);
		overflow-x: auto;
		border: var(--border-width-thin) solid var(--color-border-default);
		border-radius: var(--radius-lg);
		background: var(--color-bg-surface);
	}
	table {
		width: 100%;
		border-collapse: collapse;
	}
	th {
		padding: var(--space-3) var(--space-4);
		color: var(--color-text-muted);
		font: 700 13px/16px var(--font-sans);
		letter-spacing: 0.08em;
		text-align: left;
		text-transform: uppercase;
	}
	td {
		padding: var(--space-3) var(--space-4);
		border-top: var(--border-width-thin) solid var(--color-border-default);
		vertical-align: middle;
	}
	td strong {
		display: block;
	}
	.by {
		margin-left: var(--space-2);
	}
	.act {
		white-space: nowrap;
		text-align: right;
	}
	.empty {
		padding: var(--space-8) var(--space-6);
		border: var(--border-width-thin) dashed var(--color-border-strong);
		border-radius: var(--radius-lg);
		color: var(--color-text-muted);
		text-align: center;
	}
	.sr-only {
		position: absolute;
		width: 1px;
		height: 1px;
		overflow: hidden;
		clip-path: inset(50%);
	}
	.dialog-actions {
		display: flex;
		justify-content: flex-end;
		gap: var(--space-3);
	}
</style>
