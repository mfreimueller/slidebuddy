<script lang="ts">
	import { errorText, t } from '#lib/i18n/index.svelte.js';
	import type { DeckAssetInfo } from '#lib/types.js';
	import Icon from '../Icon.svelte';

	interface Props {
		upload: (file: File) => Promise<DeckAssetInfo>;
		/** Called with the Markdown to insert (`![](images/x.png)`). */
		oninsert: (markdown: string) => void;
	}
	let { upload, oninsert }: Props = $props();

	let input = $state<HTMLInputElement>();
	let busy = $state(false);
	let error = $state<string | null>(null);

	async function take(file: File | undefined) {
		if (!file) return;
		error = null;
		if (!file.type.startsWith('image/')) {
			error = t.editor.image.notImage;
			return;
		}
		busy = true;
		try {
			oninsert(`![](${(await upload(file)).path})`);
		} catch (e) {
			error = errorText(e, t.editor.image.uploadFailed);
		} finally {
			busy = false;
		}
	}
</script>

<div class="wrap">
	<button type="button" disabled={busy} onclick={() => input?.click()}>
		<Icon name="image" size={16} />
		{busy ? t.editor.image.uploading : t.editor.image.insert}
	</button>
	<input
		bind:this={input}
		type="file"
		hidden
		accept="image/png,image/jpeg,image/gif,image/webp,image/svg+xml"
		onchange={(e) => {
			void take(e.currentTarget.files?.[0]);
			e.currentTarget.value = '';
		}}
	/>
	{#if error}<span class="error" role="alert">{error}</span>{/if}
</div>

<style>
	.wrap {
		display: inline-flex;
		align-items: center;
		gap: var(--space-3);
	}
	button {
		display: inline-flex;
		align-items: center;
		gap: 6px;
		padding: 6px 12px;
		border: var(--border-width-thin) solid var(--color-border-strong);
		border-radius: var(--radius-sm);
		background: var(--color-bg-surface);
		font: 700 14px/18px var(--font-sans);
		cursor: pointer;
	}
	button:disabled {
		opacity: 0.6;
	}
	.error {
		color: var(--color-text-danger);
		font: 400 13px/18px var(--font-sans);
	}
</style>
