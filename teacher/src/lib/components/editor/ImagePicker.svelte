<script lang="ts">
	import { deckAssetUrl } from '#lib/presentDeck.js';
	import { errorText, t } from '#lib/i18n/index.svelte.js';
	import type { DeckAssetInfo } from '#lib/types.js';
	import Icon from '../Icon.svelte';

	interface Props {
		slug: string;
		/** Current image path ('' for none). */
		src: string;
		assets: DeckAssetInfo[];
		upload: (file: File) => Promise<DeckAssetInfo>;
		onpick: (path: string) => void;
		label?: string;
	}
	let { slug, src, assets, upload, onpick, label }: Props = $props();
	const shownLabel = $derived(label ?? t.editor.image.label);

	const uid = $props.id();
	let busy = $state(false);
	let over = $state(false);
	let error = $state<string | null>(null);
	let input = $state<HTMLInputElement>();

	async function take(file: File | undefined) {
		if (!file) return;
		error = null;
		if (!file.type.startsWith('image/')) {
			error = t.editor.image.notImage;
			return;
		}
		busy = true;
		try {
			onpick((await upload(file)).path);
		} catch (e) {
			error = errorText(e, t.editor.image.uploadFailed);
		} finally {
			busy = false;
		}
	}

	function onDrop(e: DragEvent) {
		e.preventDefault();
		over = false;
		void take(e.dataTransfer?.files[0]);
	}
</script>

<div class="picker">
	<span class="label">{shownLabel}</span>
	<div
		class="drop"
		class:over
		role="group"
		aria-label={shownLabel}
		ondragover={(e) => {
			e.preventDefault();
			over = true;
		}}
		ondragleave={() => (over = false)}
		ondrop={onDrop}
	>
		{#if src}
			<img src={deckAssetUrl(slug, src)} alt={t.editor.image.previewAlt} />
			<code>{src}</code>
		{:else}
			<Icon name="image" size={28} />
			<p>{t.editor.image.none}</p>
		{/if}
		<p class="drag">{over ? t.editor.image.dropActive : t.editor.image.drop} {t.editor.image.or}</p>
		<button type="button" class="choose" disabled={busy} onclick={() => input?.click()}>
			<Icon name="upload" size={16} />
			{busy ? t.editor.image.uploading : src ? t.editor.image.replace : t.editor.image.choose}
		</button>
		<input
			bind:this={input}
			class="file"
			type="file"
			accept="image/png,image/jpeg,image/gif,image/webp,image/svg+xml"
			tabindex="-1"
			aria-hidden="true"
			onchange={(e) => {
				void take(e.currentTarget.files?.[0]);
				e.currentTarget.value = '';
			}}
		/>
	</div>
	<p class="hint">{t.editor.image.note}</p>
	{#if error}<p class="error" role="alert">{error}</p>{/if}
	{#if assets.length > 0}
		<label class="existing" for="{uid}-existing">{t.editor.image.existing}</label>
		<select id="{uid}-existing" value={assets.some((a) => a.path === src) ? src : ''} onchange={(e) => e.currentTarget.value && onpick(e.currentTarget.value)}>
			<option value="">{t.editor.image.existingNone}</option>
			{#each assets as a (a.path)}<option value={a.path}>{a.path}</option>{/each}
		</select>
	{/if}
</div>

<style>
	.picker {
		display: flex;
		flex-direction: column;
		gap: 6px;
	}
	.label,
	.existing {
		font: 700 14px/18px var(--font-sans);
	}
	.drop {
		display: flex;
		flex-direction: column;
		align-items: center;
		gap: var(--space-2);
		padding: var(--space-5);
		border: var(--border-width-default) dashed var(--color-border-strong);
		border-radius: var(--radius-md);
		background: var(--color-bg-surface);
		color: var(--color-text-muted);
		text-align: center;
	}
	.drop.over {
		border-color: var(--color-border-selected);
		background: var(--color-bg-selected);
	}
	img {
		max-width: 100%;
		max-height: 140px;
		border-radius: var(--radius-sm);
		object-fit: contain;
	}
	code {
		font: 400 13px/18px var(--font-mono);
		word-break: break-all;
	}
	.drag {
		font: 400 14px/20px var(--font-sans);
	}
	.choose {
		display: inline-flex;
		align-items: center;
		gap: 6px;
		padding: 8px 16px;
		border: var(--border-width-default) solid var(--color-border-strong);
		border-radius: var(--radius-md);
		background: var(--color-bg-surface);
		color: var(--color-text-primary);
		font: 700 15px/20px var(--font-sans);
		cursor: pointer;
	}
	.choose:disabled {
		opacity: 0.6;
		cursor: progress;
	}
	.file {
		display: none;
	}
	.hint {
		color: var(--color-text-muted);
		font: 400 13px/18px var(--font-sans);
	}
	.error {
		color: var(--color-text-danger);
		font: 400 14px/20px var(--font-sans);
	}
	select {
		height: 44px;
		padding: 0 var(--space-3);
		border: var(--border-width-default) solid var(--color-border-strong);
		border-radius: var(--radius-md);
		background: var(--color-bg-surface);
		font-size: 15px;
	}
</style>
