<script lang="ts">
	import { api, ApiError } from '#lib/api.js';
	import { accessOf, plural, relativeTime, studentSummary } from '#lib/courses.js';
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
	let busy = $state<string | null>(null);
	let error = $state<string | null>(null);

	const url = (s: CourseStudentState, action: 'revoke' | 'restore') =>
		`/courses/${encodeURIComponent(courseId)}/students/${encodeURIComponent(s.email)}/${action}`;

	async function run(s: CourseStudentState, action: 'revoke' | 'restore') {
		busy = s.email;
		error = null;
		try {
			await api(url(s, action), { method: 'POST', body: {} });
			confirmOpen = false;
			await onchange();
		} catch (e) {
			confirmOpen = false;
			error = e instanceof ApiError ? e.message : `Could not ${action} access.`;
		} finally {
			busy = null;
		}
	}
</script>

<p class="t-body-m muted">{studentSummary(students)}</p>
{#if error}<p class="t-body-m notice" role="alert">{error}</p>{/if}

{#if students.length === 0}
	<p class="t-body-m empty">This course has no students in the roster.</p>
{:else}
	<div class="table-wrap">
		<table>
			<thead>
				<tr><th>Student</th><th>Access</th><th>Last seen</th><th>Participation</th><th><span class="sr-only">Actions</span></th></tr>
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
							{#if access === 'revoked'}<Badge tone="incorrect">Revoked</Badge>
							{:else if access === 'signed-in'}<Badge tone="correct">Signed in</Badge>
								{#if s.signInMethod === 'name'}<span class="t-body-s muted by">by name</span>{/if}
							{:else}<Badge>Never signed in</Badge>{/if}
						</td>
						<td class="t-body-s muted">{s.lastSeenAt ? relativeTime(s.lastSeenAt) : '—'}</td>
						<td class="t-body-s">{s.attended} of {plural(lessonCount, 'lesson')}</td>
						<td class="act">
							{#if access === 'revoked'}
								<Button variant="secondary" loading={busy === s.email} onclick={() => run(s, 'restore')}>Restore</Button>
							{:else}
								<Button
									variant="ghost"
									onclick={() => {
										confirming = s;
										confirmOpen = true;
									}}
								>
									Revoke
								</Button>
							{/if}
						</td>
					</tr>
				{/each}
			</tbody>
		</table>
	</div>
{/if}

<Dialog bind:open={confirmOpen} title="Revoke access?" width={460}>
	{#if confirming}
		<p class="t-body-m">
			<strong>{confirming.name}</strong> can no longer open this course. Other courses are not affected. If a presentation of this
			course is running, they drop out of it right away. You can restore access at any time.
		</p>
		<div class="dialog-actions">
			<Button variant="ghost" onclick={() => (confirmOpen = false)}>Cancel</Button>
			<Button variant="danger" loading={busy === confirming.email} onclick={() => confirming && run(confirming, 'revoke')}>
				Revoke access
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
