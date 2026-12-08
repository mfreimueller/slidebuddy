<script lang="ts">
	import { api } from '#lib/api.js';
	import { accessOf, relativeTime, studentSummary } from '#lib/courses.js';
	import { errorText, t } from '#lib/i18n/index.svelte.js';
	import { parseStudentList } from '#lib/studentList.js';
	import type { CourseStudentState } from '#lib/types.js';
	import Badge from '../Badge.svelte';
	import Button from '../Button.svelte';
	import ConfirmDialog from '../ConfirmDialog.svelte';
	import Dialog from '../Dialog.svelte';
	import Icon from '../Icon.svelte';
	import Menu, { type MenuItem } from '../Menu.svelte';
	import TextArea from '../TextArea.svelte';
	import TextField from '../TextField.svelte';

	interface Props {
		courseId: string;
		students: CourseStudentState[];
		/** Presentations held in the course. */
		lessonCount: number;
		/** Archived school year: students cannot be added or removed. */
		archived?: boolean;
		/** Called after a revoke/restore so the page reloads the course. */
		onchange: () => Promise<void>;
	}
	let { courseId, students, lessonCount, archived = false, onchange }: Props = $props();

	let confirming = $state<CourseStudentState | null>(null);
	let confirmOpen = $state(false);
	let signingOut = $state<CourseStudentState | null>(null);
	let signOutOpen = $state(false);
	let busy = $state<string | null>(null);
	let error = $state<string | null>(null);
	let notice = $state<string | null>(null);

	const base = $derived(`/courses/${encodeURIComponent(courseId)}/students`);

	// Add dialog
	let addOpen = $state(false);
	let addTab = $state<'single' | 'list'>('single');
	let addError = $state<string | null>(null);
	let adding = $state(false);
	let name = $state('');
	let email = $state('');
	let lastName = $state('');
	let nameError = $state<string | null>(null);
	let emailError = $state<string | null>(null);
	let listText = $state('');
	const parsed = $derived(parseStudentList(listText, students.map((s) => s.email)));
	const newLines = $derived(parsed.filter((l) => l.status === 'new'));
	const hasErrors = $derived(parsed.some((l) => l.status === 'error'));

	// Remove dialog
	let removing = $state<CourseStudentState | null>(null);
	let removeOpen = $state(false);
	let removeError = $state<string | null>(null);
	let removeBusy = $state(false);

	function openAdd() {
		name = email = lastName = listText = '';
		nameError = emailError = addError = null;
		addTab = 'single';
		addOpen = true;
	}

	async function submitAdd(list: { email: string; name: string; lastName?: string }[]) {
		adding = true;
		addError = null;
		try {
			const res = await api<{ added: CourseStudentState[]; skipped: string[] }>(base, { method: 'POST', body: { students: list } });
			addOpen = false;
			notice = t.students.addedNotice(res.added.length, res.skipped.length);
			error = null;
			await onchange();
		} catch (e) {
			addError = errorText(e, t.students.addFailed);
		} finally {
			adding = false;
		}
	}

	function addSingle(e: SubmitEvent) {
		e.preventDefault();
		nameError = name.trim() === '' ? t.students.nameRequired : null;
		emailError = email.trim() === '' ? t.students.emailRequired : null;
		if (nameError || emailError) return;
		const last = lastName.trim();
		void submitAdd([{ email: email.trim(), name: name.trim(), ...(last ? { lastName: last } : {}) }]);
	}

	const addList = () => submitAdd(newLines.map((l) => ({ email: l.email, name: l.name })));

	async function remove(s: CourseStudentState) {
		removeBusy = true;
		removeError = null;
		try {
			await api(`${base}/${encodeURIComponent(s.email)}`, { method: 'DELETE' });
			removeOpen = false;
			notice = null;
			await onchange();
		} catch (e) {
			removeError = errorText(e, t.students.removeFailed);
		} finally {
			removeBusy = false;
		}
	}

	// Row menu
	let menuStudent = $state<CourseStudentState | null>(null);
	let menuOpen = $state(false);
	let menuPos = $state({ x: 0, y: 0 });
	const menuItems = (s: CourseStudentState): MenuItem[] => [
		...(s.source === 'added' ? [{ label: t.students.editName, onselect: () => openEdit(s) }] : []),
		...(s.source === 'added' ? [{ label: t.students.remove, danger: true, onselect: () => askRemove(s) }] : [])
	];
	function toggleMenu(e: MouseEvent, s: CourseStudentState) {
		const r = (e.currentTarget as HTMLElement).getBoundingClientRect();
		menuPos = { x: r.right - 200, y: r.bottom + 4 };
		menuOpen = menuStudent?.email === s.email ? !menuOpen : true;
		menuStudent = s;
	}
	function askRemove(s: CourseStudentState) {
		removing = s;
		removeError = null;
		removeOpen = true;
	}

	// Edit dialog (web-added students)
	let editing = $state<CourseStudentState | null>(null);
	let editOpen = $state(false);
	let editName = $state('');
	let editLast = $state('');
	let editNameError = $state<string | null>(null);
	let editError = $state<string | null>(null);
	let saving = $state(false);
	function openEdit(s: CourseStudentState) {
		editing = s;
		editName = s.name;
		editLast = s.lastName ?? '';
		editNameError = editError = null;
		editOpen = true;
	}
	async function saveEdit(e: SubmitEvent) {
		e.preventDefault();
		if (!editing) return;
		editNameError = editName.trim() === '' ? t.students.nameRequired : null;
		if (editNameError) return;
		saving = true;
		editError = null;
		try {
			await api(`${base}/${encodeURIComponent(editing.email)}`, {
				method: 'PATCH',
				body: { name: editName.trim(), lastName: editLast.trim() || null }
			});
			editOpen = false;
			await onchange();
		} catch (err) {
			editError = errorText(err, t.students.editFailed);
		} finally {
			saving = false;
		}
	}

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

<div class="toolbar">
	<p class="t-body-m muted">{studentSummary(students)}</p>
	{#if !archived}<Button onclick={openAdd}>{t.students.add}</Button>{/if}
</div>
{#if notice}<p class="t-body-m info" role="status">{notice}</p>{/if}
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
							{#if s.source === 'added'}<Badge tone="info">{t.students.webAdded}</Badge>{/if}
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
							{#if !archived && menuItems(s).length > 0}
								<button type="button" class="more" aria-label={t.students.more(s.name)} aria-haspopup="menu" aria-expanded={menuOpen && menuStudent?.email === s.email} onclick={(e) => toggleMenu(e, s)}>
									<Icon name="more" size={18} />
								</button>
							{/if}
						</td>
					</tr>
				{/each}
			</tbody>
		</table>
	</div>
{/if}

<Dialog bind:open={addOpen} title={t.students.addTitle} width={620}>
	<div class="tabs" role="tablist">
		<button type="button" role="tab" aria-selected={addTab === 'single'} onclick={() => (addTab = 'single')}>{t.students.tabSingle}</button>
		<button type="button" role="tab" aria-selected={addTab === 'list'} onclick={() => (addTab = 'list')}>{t.students.tabList}</button>
	</div>
	{#if addTab === 'single'}
		<form class="form" onsubmit={addSingle} novalidate>
			<TextField label={t.students.fieldName} bind:value={name} error={nameError} required />
			<TextField label={t.students.fieldEmail} type="email" bind:value={email} error={emailError} required />
			<TextField label={t.students.fieldLastName} bind:value={lastName} />
			{#if addError}<p class="t-body-s error" role="alert">{addError}</p>{/if}
			<div class="dialog-actions">
				<Button variant="ghost" onclick={() => (addOpen = false)}>{t.common.cancel}</Button>
				<Button type="submit" loading={adding}>{t.students.submitSingle}</Button>
			</div>
		</form>
	{:else}
		<div class="form">
			<TextArea label={t.students.listLabel} bind:value={listText} rows={6} hint={t.students.listHint} mono />
			{#if parsed.length > 0}
				<div class="table-wrap preview">
					<table>
						<thead>
							<tr><th>{t.students.previewLine}</th><th>{t.students.student}</th><th>{t.students.previewStatus}</th></tr>
						</thead>
						<tbody>
							{#each parsed as l (l.line)}
								<tr>
									<td class="t-body-s muted">{l.line}</td>
									<td>
										<strong class="t-label-m">{l.name || '—'}</strong>
										<span class="t-body-s muted">{l.email || '—'}</span>
									</td>
									<td>
										{#if l.status === 'new'}<Badge tone="correct">{t.students.previewNew}</Badge>
										{:else if l.status === 'existing'}<Badge>{t.students.previewExisting}</Badge>
										{:else}<span class="t-body-s error">{l.error ? t.students.lineErrors[l.error] : ''}</span>{/if}
									</td>
								</tr>
							{/each}
						</tbody>
					</table>
				</div>
			{/if}
			{#if addError}<p class="t-body-s error" role="alert">{addError}</p>{/if}
			<div class="dialog-actions">
				<Button variant="ghost" onclick={() => (addOpen = false)}>{t.common.cancel}</Button>
				<Button loading={adding} disabled={hasErrors || newLines.length === 0} onclick={addList}>{t.students.submitList(newLines.length)}</Button>
			</div>
		</div>
	{/if}
</Dialog>

<Menu
	open={menuOpen}
	items={menuStudent ? menuItems(menuStudent) : []}
	label={t.students.more(menuStudent?.name ?? '')}
	pos={menuPos}
	onclose={() => (menuOpen = false)}
/>

<Dialog bind:open={editOpen} title={t.students.editTitle} width={460}>
	<form class="form" onsubmit={saveEdit} novalidate>
		<TextField label={t.students.fieldName} bind:value={editName} error={editNameError} required />
		<TextField label={t.students.fieldLastName} bind:value={editLast} />
		{#if editError}<p class="t-body-s error" role="alert">{editError}</p>{/if}
		<div class="dialog-actions">
			<Button variant="ghost" onclick={() => (editOpen = false)}>{t.common.cancel}</Button>
			<Button type="submit" loading={saving}>{t.students.editSave}</Button>
		</div>
	</form>
</Dialog>

<ConfirmDialog
	bind:open={removeOpen}
	title={t.students.removeTitle}
	text={removing ? `${removing.name} ${t.students.removeAfter}` : ''}
	confirm={t.students.removeConfirm}
	danger
	busy={removeBusy}
	error={removeError}
	onconfirm={() => removing && remove(removing)}
/>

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
	.toolbar {
		display: flex;
		align-items: center;
		justify-content: space-between;
		gap: var(--space-4);
	}
	.info {
		margin: var(--space-3) 0;
		padding: var(--space-3) var(--space-4);
		border-radius: var(--radius-md);
		background: var(--color-bg-selected);
		color: var(--color-text-info);
	}
	.error {
		color: var(--color-text-danger);
	}
	.tabs {
		display: flex;
		gap: var(--space-2);
		margin-bottom: var(--space-4);
	}
	.tabs button {
		padding: 6px var(--space-4);
		border: 0;
		border-radius: var(--radius-full);
		background: none;
		color: var(--color-text-secondary);
		font: 700 14px/20px var(--font-sans);
		cursor: pointer;
	}
	.tabs button:hover {
		background: var(--color-bg-subtle);
	}
	.tabs button[aria-selected='true'] {
		background: var(--color-bg-selected);
		color: var(--color-text-info);
	}
	.more {
		display: inline-grid;
		place-items: center;
		width: 36px;
		height: 36px;
		padding: 0;
		border: 0;
		border-radius: var(--radius-sm);
		background: none;
		color: var(--color-text-muted);
		cursor: pointer;
		vertical-align: middle;
	}
	.more:hover {
		background: var(--color-bg-subtle);
	}
	.form {
		display: flex;
		flex-direction: column;
		gap: var(--space-4);
	}
	.preview {
		max-height: 260px;
		margin-top: 0;
		overflow-y: auto;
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
