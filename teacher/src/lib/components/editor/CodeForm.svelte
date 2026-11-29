<script lang="ts">
	import type { CodeForm } from '#lib/editor/forms.js';
	import { t } from '#lib/i18n/index.svelte.js';
	import TextArea from '../TextArea.svelte';
	import TextField from '../TextField.svelte';
	import ExtraTexts from './ExtraTexts.svelte';
	import HighlightBox from './HighlightBox.svelte';
	import NotesField from './NotesField.svelte';

	interface Props {
		form: CodeForm;
		onchange: (form: CodeForm) => void;
	}
	let { form, onchange }: Props = $props();
</script>

<TextField label={t.editor.fields.heading} bind:value={() => form.heading, (heading) => onchange({ ...form, heading })} />
<TextField
	label={t.editor.fields.language}
	hint={t.editor.fields.languageHint}
	bind:value={() => form.language, (language) => onchange({ ...form, language })}
/>
<TextArea label={t.editor.fields.code} mono rows={10} bind:value={() => form.code, (code) => onchange({ ...form, code })} />
<HighlightBox box={form.box} position={form.boxPosition} onchange={(box, boxPosition) => onchange({ ...form, box, boxPosition })} />
<ExtraTexts intro={form.intro} outro={form.outro} onchange={(patch) => onchange({ ...form, ...patch })} />
<NotesField notes={form.notes} onchange={(notes) => onchange({ ...form, notes })} />
