<script lang="ts">
	import type { ImageForm } from '#lib/editor/forms.js';
	import type { EditorSession } from '#lib/editor/session.svelte.js';
	import { t } from '#lib/i18n/index.svelte.js';
	import TextField from '../TextField.svelte';
	import ExtraTexts from './ExtraTexts.svelte';
	import HighlightBox from './HighlightBox.svelte';
	import ImagePicker from './ImagePicker.svelte';
	import NotesField from './NotesField.svelte';

	interface Props {
		form: ImageForm;
		session: EditorSession;
		onchange: (form: ImageForm) => void;
	}
	let { form, session, onchange }: Props = $props();

	const setImage = (patch: Partial<ImageForm['image']>) => onchange({ ...form, image: { ...form.image, ...patch } });
</script>

<TextField label={t.editor.fields.heading} bind:value={() => form.heading, (heading) => onchange({ ...form, heading })} />
<ImagePicker slug={session.slug} src={form.image.src} assets={session.assets} upload={(f) => session.uploadImage(f)} onpick={(src) => setImage({ src })} />
<TextField
	label={t.editor.fields.imageAlt}
	hint={t.editor.fields.imageAltHint}
	bind:value={() => form.image.alt, (alt) => setImage({ alt })}
/>
<div class="size">
	<TextField label={t.editor.fields.width} bind:value={() => form.image.width, (width) => setImage({ width })} />
	<TextField label={t.editor.fields.height} bind:value={() => form.image.height, (height) => setImage({ height })} />
</div>
<p class="hint">{t.editor.fields.sizeHint}</p>
<HighlightBox box={form.box} position={form.boxPosition} onchange={(box, boxPosition) => onchange({ ...form, box, boxPosition })} />
<ExtraTexts intro={form.intro} outro={form.outro} onchange={(patch) => onchange({ ...form, ...patch })} />
<NotesField notes={form.notes} onchange={(notes) => onchange({ ...form, notes })} />

<style>
	.size {
		display: grid;
		grid-template-columns: 1fr 1fr;
		gap: var(--space-3);
	}
	.hint {
		margin-top: calc(var(--space-2) * -1);
		color: var(--color-text-muted);
		font: 400 13px/18px var(--font-sans);
	}
</style>
