<script lang="ts">
	import type { TwoColumnsForm } from '#lib/editor/forms.js';
	import { t } from '#lib/i18n/index.svelte.js';
	import TextField from '../TextField.svelte';
	import ListEditor from './ListEditor.svelte';
	import NotesField from './NotesField.svelte';

	interface Props {
		form: TwoColumnsForm;
		onchange: (form: TwoColumnsForm) => void;
	}
	let { form, onchange }: Props = $props();
</script>

<TextField label={t.editor.fields.heading} bind:value={() => form.heading, (heading) => onchange({ ...form, heading })} />
<ListEditor label={t.editor.fields.left} list={form.left} styleSwitch onchange={(left) => onchange({ ...form, left })} />
<ListEditor label={t.editor.fields.right} list={form.right} styleSwitch onchange={(right) => onchange({ ...form, right })} />
<NotesField notes={form.notes} onchange={(notes) => onchange({ ...form, notes })} />
