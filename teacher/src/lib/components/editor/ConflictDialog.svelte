<script lang="ts">
	import type { EditorSession } from '#lib/editor/session.svelte.js';
	import { errorText, t } from '#lib/i18n/index.svelte.js';
	import Button from '../Button.svelte';
	import Dialog from '../Dialog.svelte';

	interface Props {
		session: EditorSession;
	}
	let { session }: Props = $props();

	let busy = $state(false);
	let error = $state<string | null>(null);
	let copied = $state(false);
	let area = $state<HTMLTextAreaElement>();
	const uid = $props.id();

	// The dialog cannot be dismissed: the only way out is "Reload".
	let open = $derived(session.saveState === 'conflict');
	const text = $derived(
		session.conflict?.updatedVia === 'agent'
			? t.editor.conflict.agentText(session.conflict.updatedBy)
			: t.editor.conflict.text(session.conflict?.updatedBy ?? t.editor.conflict.someone)
	);

	async function reload() {
		busy = true;
		error = null;
		try {
			await session.reload();
		} catch (e) {
			error = errorText(e, t.editor.conflict.reloadFailed);
		} finally {
			busy = false;
		}
	}

	async function copy() {
		try {
			await navigator.clipboard.writeText(session.markdown);
			copied = true;
		} catch {
			area?.select();
			error = t.common.copyBlocked;
		}
	}
</script>

<Dialog {open} dismissible={false} title={t.editor.conflict.title} width={640}>
	<p class="t-body-m"><strong>{text}</strong></p>
	<p class="t-body-m">{t.editor.conflict.explain}</p>
	<div class="unsaved">
		<label class="t-label-s" for="{uid}-md">{t.editor.conflict.unsaved}</label>
		<textarea id="{uid}-md" bind:this={area} readonly rows="10" value={session.markdown} onfocus={(e) => e.currentTarget.select()}></textarea>
	</div>
	{#if error}<p class="t-body-s error" role="alert">{error}</p>{/if}
	<div class="actions">
		<Button variant="secondary" onclick={copy}>{copied ? t.common.copied : t.editor.conflict.copy}</Button>
		<Button loading={busy} onclick={reload}>{t.editor.conflict.reload}</Button>
	</div>
</Dialog>

<style>
	.unsaved {
		display: flex;
		flex-direction: column;
		gap: 6px;
	}
	textarea {
		padding: 10px 12px;
		border: var(--border-width-default) solid var(--color-border-strong);
		border-radius: var(--radius-md);
		background: var(--color-bg-page);
		font: 400 13px/18px var(--font-mono);
		resize: vertical;
	}
	.actions {
		display: flex;
		justify-content: flex-end;
		gap: var(--space-3);
	}
	.error {
		color: var(--color-text-danger);
	}
</style>
