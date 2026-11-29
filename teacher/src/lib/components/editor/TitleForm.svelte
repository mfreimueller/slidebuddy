<script lang="ts">
	import type { TitleForm } from '#lib/editor/forms.js';
	import { t } from '#lib/i18n/index.svelte.js';
	import TextField from '../TextField.svelte';
	import NotesField from './NotesField.svelte';

	interface Props {
		form: TitleForm;
		onchange: (form: TitleForm) => void;
	}
	let { form, onchange }: Props = $props();
</script>

<TextField label={t.editor.fields.title} bind:value={() => form.title, (title) => onchange({ ...form, title })} />
<TextField label={t.editor.fields.subtitle} bind:value={() => form.subtitle, (subtitle) => onchange({ ...form, subtitle })} />
<NotesField notes={form.notes} onchange={(notes) => onchange({ ...form, notes })} />
