<script lang="ts">
	import type { BackgroundForm } from '#lib/editor/forms.js';
	import type { EditorSession } from '#lib/editor/session.svelte.js';
	import { t } from '#lib/i18n/index.svelte.js';
	import TextField from '../TextField.svelte';
	import ImagePicker from './ImagePicker.svelte';
	import NotesField from './NotesField.svelte';

	interface Props {
		form: BackgroundForm;
		session: EditorSession;
		onchange: (form: BackgroundForm) => void;
	}
	let { form, session, onchange }: Props = $props();
</script>

<ImagePicker slug={session.slug} src={form.src} assets={session.assets} upload={(f) => session.uploadImage(f)} onpick={(src) => onchange({ ...form, src })} />
<TextField
	label={t.editor.fields.bgOptions}
	hint={t.editor.fields.bgOptionsHint}
	bind:value={() => form.options, (options) => onchange({ ...form, options })}
/>
<NotesField notes={form.notes} onchange={(notes) => onchange({ ...form, notes })} />
