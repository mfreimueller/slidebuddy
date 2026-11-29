<script lang="ts">
	import { t } from '#lib/i18n/index.svelte.js';
	import FormatField from './FormatField.svelte';

	interface Props {
		intro: string;
		outro: string;
		onchange: (patch: { intro?: string; outro?: string }) => void;
	}
	let { intro, outro, onchange }: Props = $props();
</script>

<details class="extra" open={intro !== '' || outro !== ''}>
	<summary>{t.editor.fields.intro} / {t.editor.fields.outro} ({t.editor.fields.optional})</summary>
	<div class="body">
		<FormatField label={t.editor.fields.intro} multiline rows={2} value={intro} oninput={(v) => onchange({ intro: v })} />
		<FormatField label={t.editor.fields.outro} multiline rows={2} value={outro} oninput={(v) => onchange({ outro: v })} />
	</div>
</details>

<style>
	.extra {
		border: var(--border-width-thin) solid var(--color-border-default);
		border-radius: var(--radius-lg);
		background: var(--color-bg-surface);
	}
	summary {
		padding: var(--space-3) var(--space-5);
		font: 700 14px/20px var(--font-sans);
		cursor: pointer;
	}
	.body {
		display: flex;
		flex-direction: column;
		gap: var(--space-4);
		padding: 0 var(--space-5) var(--space-5);
	}
</style>
