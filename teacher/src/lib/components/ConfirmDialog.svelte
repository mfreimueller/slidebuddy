<script lang="ts">
	import { t } from '#lib/i18n/index.svelte.js';
	import Button from './Button.svelte';
	import Dialog from './Dialog.svelte';

	interface Props {
		open: boolean;
		title: string;
		text: string;
		confirm: string;
		danger?: boolean;
		busy?: boolean;
		error?: string | null;
		/** Extra paragraph under the text. */
		note?: string;
		disabled?: boolean;
		onconfirm: () => void;
	}
	let { open = $bindable(), title, text, confirm, danger = false, busy = false, error = null, note, disabled = false, onconfirm }: Props = $props();
</script>

<Dialog bind:open {title} width={460}>
	<p class="t-body-m">{text}</p>
	{#if note}<p class="t-body-s note">{note}</p>{/if}
	{#if error}<p class="t-body-s error" role="alert">{error}</p>{/if}
	<div class="actions">
		<Button variant="secondary" onclick={() => (open = false)}>{t.common.cancel}</Button>
		<Button variant={danger ? 'danger' : 'primary'} loading={busy} {disabled} onclick={onconfirm}>{confirm}</Button>
	</div>
</Dialog>

<style>
	.actions {
		display: flex;
		justify-content: flex-end;
		gap: var(--space-3);
	}
	.note {
		color: var(--color-text-muted);
	}
	.error {
		color: var(--color-text-danger);
	}
</style>
