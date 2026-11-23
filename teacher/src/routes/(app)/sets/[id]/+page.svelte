<script lang="ts">
	import { goto } from '$app/navigation';
	import { page } from '$app/state';
	import { api, ApiError } from '#lib/api.js';
	import Badge from '#lib/components/Badge.svelte';
	import Button from '#lib/components/Button.svelte';
	import Dialog from '#lib/components/Dialog.svelte';
	import PageHeader from '#lib/components/PageHeader.svelte';
	import TextArea from '#lib/components/TextArea.svelte';
	import TextField from '#lib/components/TextField.svelte';
	import { TYPE_LABEL, exerciseMeta, type ExerciseSet, type NameMode, type Session } from '#lib/types.js';

	const setId = $derived(page.params.id ?? '');

	let set = $state<ExerciseSet | null>(null);
	let loading = $state(true);
	let loadError = $state<string | null>(null);
	let mutating = $state(false);
	let actionError = $state<string | null>(null);

	let settingsOpen = $state(false);
	let editTitle = $state('');
	let editMode = $state<NameMode>('named');
	let settingsError = $state<string | null>(null);
	let saving = $state(false);

	let importOpen = $state(false);
	let jsonText = $state('');
	let importMode = $state<'replace' | 'append'>('replace');
	let importError = $state<string | null>(null);
	let importing = $state(false);
	let fileInput = $state<HTMLInputElement>();

	let startOpen = $state(false);
	let startMode = $state<NameMode>('named');
	let startError = $state<string | null>(null);
	let starting = $state(false);

	$effect(() => {
		void load(setId);
	});

	async function load(id: string) {
		if (!id) return;
		loading = true;
		loadError = null;
		set = null;
		try {
			const res = await api<{ set: ExerciseSet }>(`/teacher/sets/${id}`);
			set = res.set;
		} catch (err) {
			loadError = err instanceof ApiError ? err.message : 'Something went wrong.';
		} finally {
			loading = false;
		}
	}

	function openSettings() {
		if (!set) return;
		editTitle = set.title;
		editMode = set.nameMode;
		settingsError = null;
		settingsOpen = true;
	}

	async function saveSettings(e: SubmitEvent) {
		e.preventDefault();
		if (!set) return;
		settingsError = null;
		saving = true;
		try {
			const res = await api<{ set: ExerciseSet }>(`/teacher/sets/${set.id}`, {
				method: 'PATCH',
				body: { title: editTitle, nameMode: editMode }
			});
			set = res.set;
			settingsOpen = false;
		} catch (err) {
			settingsError = err instanceof ApiError ? err.message : 'Something went wrong.';
		} finally {
			saving = false;
		}
	}

	function openImport() {
		jsonText = '';
		importMode = set && set.exercises.length > 0 ? 'append' : 'replace';
		importError = null;
		importOpen = true;
	}

	async function pickFile(e: Event) {
		const input = e.target as HTMLInputElement;
		const file = input.files?.[0];
		if (file) jsonText = await file.text();
		input.value = '';
	}

	async function doImport(e: SubmitEvent) {
		e.preventDefault();
		if (!set) return;
		importError = null;
		let parsed: unknown;
		try {
			parsed = JSON.parse(jsonText);
		} catch {
			importError = 'That is not valid JSON.';
			return;
		}
		importing = true;
		try {
			const body = { ...(parsed as object), mode: importMode };
			const res = await api<{ set: ExerciseSet }>(`/teacher/sets/${set.id}/import`, { method: 'POST', body });
			set = res.set;
			importOpen = false;
		} catch (err) {
			importError = err instanceof ApiError ? err.message : 'Something went wrong.';
		} finally {
			importing = false;
		}
	}

	async function move(index: number, delta: number) {
		if (!set || mutating) return;
		const ids = set.exercises.map((ex) => ex.id);
		const target = index + delta;
		if (target < 0 || target >= ids.length) return;
		[ids[index], ids[target]] = [ids[target]!, ids[index]!];
		await mutate(() => api<{ set: ExerciseSet }>(`/teacher/sets/${set!.id}/order`, { method: 'PUT', body: { exerciseIds: ids } }));
	}

	async function removeExercise(exerciseId: string) {
		if (!set || mutating) return;
		await mutate(() => api<{ set: ExerciseSet }>(`/teacher/sets/${set!.id}/exercises/${exerciseId}`, { method: 'DELETE' }));
	}

	async function mutate(fn: () => Promise<{ set: ExerciseSet }>) {
		mutating = true;
		actionError = null;
		try {
			const res = await fn();
			set = res.set;
		} catch (err) {
			actionError = err instanceof ApiError ? err.message : 'Something went wrong.';
		} finally {
			mutating = false;
		}
	}

	function openStart() {
		if (!set) return;
		startMode = set.nameMode;
		startError = null;
		startOpen = true;
	}

	async function startSession(e: SubmitEvent) {
		e.preventDefault();
		if (!set) return;
		startError = null;
		starting = true;
		try {
			const res = await api<{ session: Session }>('/teacher/sessions', {
				method: 'POST',
				body: { setId: set.id, nameMode: startMode }
			});
			await goto(`/sessions/${res.session.id}`);
		} catch (err) {
			startError = err instanceof ApiError ? err.message : 'Something went wrong.';
		} finally {
			starting = false;
		}
	}
</script>

<svelte:head><title>{set ? `${set.title} · SlideBuddy` : 'Exercise set · SlideBuddy'}</title></svelte:head>

{#if loading}
	<p class="status" role="status">Loading…</p>
{:else if loadError}
	<p class="status error" role="alert">{loadError}</p>
{:else if set}
	<PageHeader
		title={set.title}
		subtitle="{set.exercises.length} exercise{set.exercises.length === 1 ? '' : 's'} · students {set.nameMode === 'named' ? 'enter their names' : 'stay anonymous'}"
		crumbs={[{ label: 'Exercise sets', href: '/sets' }, { label: set.title }]}
	>
		{#snippet actions()}
			<Button variant="secondary" onclick={openSettings}>Settings</Button>
			<Button variant="secondary" onclick={openImport}>Import JSON</Button>
			<Button onclick={openStart} disabled={(set?.exercises.length ?? 0) === 0}>Start session</Button>
		{/snippet}
	</PageHeader>

	{#if actionError}
		<p class="status error" role="alert">{actionError}</p>
	{/if}

	{#if set.exercises.length === 0}
		<div class="empty">
			<p>No exercises in this set yet.</p>
			<p class="muted">Import a JSON file with multiple choice, text answer or Parsons exercises.</p>
			<div><Button onclick={openImport}>Import exercises</Button></div>
		</div>
	{:else}
		<ol class="exercises">
			{#each set.exercises as ex, i (ex.id)}
				<li>
					<span class="pos" aria-hidden="true">{i + 1}</span>
					<div class="main">
						<div class="title-row">
							<strong>{ex.title}</strong>
							<Badge tone={ex.type === 'mc' ? 'primary' : ex.type === 'text' ? 'success' : 'warn'}>{TYPE_LABEL[ex.type]}</Badge>
						</div>
						<span class="meta">{exerciseMeta(ex)}</span>
					</div>
					<div class="controls">
						<button class="icon" aria-label="Move up" disabled={mutating || i === 0} onclick={() => move(i, -1)}>↑</button>
						<button class="icon" aria-label="Move down" disabled={mutating || i === set.exercises.length - 1} onclick={() => move(i, 1)}>↓</button>
						<button class="icon danger" aria-label="Remove {ex.title}" disabled={mutating} onclick={() => removeExercise(ex.id)}>✕</button>
					</div>
				</li>
			{/each}
		</ol>
	{/if}

	<Dialog bind:open={settingsOpen} title="Set settings">
		<form onsubmit={saveSettings} novalidate>
			<TextField label="Title" bind:value={editTitle} error={settingsError} required />
			<fieldset>
				<legend>Student names</legend>
				<label>
					<input type="radio" name="edit-mode" value="named" bind:group={editMode} />
					<span><strong>Named</strong> — students enter their name (for your Mitarbeit notes)</span>
				</label>
				<label>
					<input type="radio" name="edit-mode" value="anonymous" bind:group={editMode} />
					<span><strong>Anonymous</strong> — students appear as “Student 1”, “Student 2”, …</span>
				</label>
			</fieldset>
			<div class="dialog-actions">
				<Button variant="secondary" onclick={() => (settingsOpen = false)}>Cancel</Button>
				<Button type="submit" loading={saving} disabled={editTitle.trim() === ''}>Save</Button>
			</div>
		</form>
	</Dialog>

	<Dialog bind:open={importOpen} title="Import exercises" width={640}>
		<form onsubmit={doImport} novalidate>
			<TextArea
				label="Exercise JSON"
				bind:value={jsonText}
				rows={14}
				mono
				placeholder={'{ "exercises": [ { "type": "mc", ... } ] }'}
				hint="Paste JSON or choose a file. One bad exercise rejects the whole import."
			/>
			<div class="import-row">
				<input bind:this={fileInput} type="file" accept=".json,application/json" hidden onchange={pickFile} />
				<Button variant="secondary" onclick={() => fileInput?.click()}>Choose file…</Button>
				<label class="mode">
					Mode
					<select bind:value={importMode}>
						<option value="replace">Replace existing</option>
						<option value="append">Append</option>
					</select>
				</label>
			</div>
			{#if importError}
				<p class="import-error" role="alert">{importError}</p>
			{/if}
			<div class="dialog-actions">
				<Button variant="secondary" onclick={() => (importOpen = false)}>Cancel</Button>
				<Button type="submit" loading={importing} disabled={jsonText.trim() === ''}>Import</Button>
			</div>
		</form>
	</Dialog>

	<Dialog bind:open={startOpen} title="Start a session">
		<form onsubmit={startSession} novalidate>
			<p class="start-hint">
				Starts a live session for one presentation with a fresh code and QR. The set’s
				{set.exercises.length} exercise{set.exercises.length === 1 ? '' : 's'} are copied into the session; later edits
				to the set won’t affect it.
			</p>
			<fieldset>
				<legend>Student names</legend>
				<label>
					<input type="radio" name="start-mode" value="named" bind:group={startMode} />
					<span><strong>Named</strong> — students enter their name (for your Mitarbeit notes)</span>
				</label>
				<label>
					<input type="radio" name="start-mode" value="anonymous" bind:group={startMode} />
					<span><strong>Anonymous</strong> — students appear as “Student 1”, “Student 2”, …</span>
				</label>
			</fieldset>
			{#if startError}
				<p class="import-error" role="alert">{startError}</p>
			{/if}
			<div class="dialog-actions">
				<Button variant="secondary" onclick={() => (startOpen = false)}>Cancel</Button>
				<Button type="submit" loading={starting}>Start</Button>
			</div>
		</form>
	</Dialog>
{/if}

<style>
	.status {
		color: var(--text-muted);
	}
	.status.error {
		color: var(--danger);
		margin-bottom: 16px;
	}
	.empty {
		display: flex;
		flex-direction: column;
		align-items: center;
		gap: 8px;
		padding: 48px 32px;
		border: 1px dashed var(--border-strong);
		border-radius: var(--radius-lg);
		background: var(--surface);
		text-align: center;
	}
	.empty div {
		margin-top: 12px;
	}
	.muted {
		color: var(--text-muted);
		font-size: 13px;
	}
	.exercises {
		display: flex;
		flex-direction: column;
		gap: 8px;
		margin: 0;
		padding: 0;
		list-style: none;
	}
	.exercises li {
		display: flex;
		align-items: center;
		gap: 14px;
		padding: 14px 16px;
		border: 1px solid var(--border);
		border-radius: var(--radius-lg);
		background: var(--surface);
	}
	.pos {
		display: grid;
		place-items: center;
		width: 28px;
		height: 28px;
		border-radius: 50%;
		background: var(--surface-alt);
		color: var(--text-muted);
		font-size: 13px;
		font-weight: 600;
	}
	.main {
		display: flex;
		flex: 1;
		flex-direction: column;
		gap: 2px;
	}
	.title-row {
		display: flex;
		align-items: center;
		gap: 10px;
		flex-wrap: wrap;
	}
	.meta {
		color: var(--text-muted);
		font-size: 13px;
	}
	.controls {
		display: flex;
		gap: 4px;
	}
	.icon {
		padding: 6px 10px;
		border: 0;
		border-radius: var(--radius);
		background: none;
		color: var(--text-muted);
		cursor: pointer;
	}
	.icon:hover:not(:disabled) {
		background: var(--surface-alt);
		color: var(--text);
	}
	.icon.danger:hover:not(:disabled) {
		background: var(--danger-soft);
		color: var(--danger);
	}
	.icon:disabled {
		opacity: 0.35;
		cursor: not-allowed;
	}
	form {
		display: flex;
		flex-direction: column;
		gap: 16px;
	}
	fieldset {
		display: flex;
		flex-direction: column;
		gap: 10px;
		margin: 0;
		padding: 12px 14px;
		border: 1px solid var(--border);
		border-radius: var(--radius);
	}
	legend {
		padding: 0 6px;
		font-size: 13px;
		font-weight: 500;
	}
	fieldset label {
		display: flex;
		align-items: flex-start;
		gap: 10px;
		font-size: 13px;
		color: var(--text-muted);
	}
	fieldset input {
		margin-top: 3px;
	}
	.import-row {
		display: flex;
		align-items: center;
		justify-content: space-between;
		gap: 12px;
		flex-wrap: wrap;
	}
	.mode {
		display: flex;
		align-items: center;
		gap: 8px;
		font-size: 13px;
		color: var(--text-muted);
	}
	select {
		height: 36px;
		padding: 0 8px;
		border: 1px solid var(--border-strong);
		border-radius: var(--radius);
		background: var(--surface);
		font: inherit;
	}
	.import-error {
		padding: 10px 12px;
		border-radius: var(--radius);
		background: var(--danger-soft);
		color: var(--danger);
		font-size: 13px;
	}
	.start-hint {
		color: var(--text-muted);
		font-size: 13px;
	}
	.dialog-actions {
		display: flex;
		justify-content: flex-end;
		gap: 10px;
	}
</style>
