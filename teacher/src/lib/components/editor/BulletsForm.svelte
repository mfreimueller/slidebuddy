<script lang="ts">
	import type { BulletsForm } from '#lib/editor/forms.js';
	import { t } from '#lib/i18n/index.svelte.js';
	import TextField from '../TextField.svelte';
	import ExtraTexts from './ExtraTexts.svelte';
	import HighlightBox from './HighlightBox.svelte';
	import ListEditor from './ListEditor.svelte';
	import NotesField from './NotesField.svelte';

	interface Props {
		form: BulletsForm;
		onchange: (form: BulletsForm) => void;
	}
	let { form, onchange }: Props = $props();
</script>

<TextField label={t.editor.fields.heading} bind:value={() => form.heading, (heading) => onchange({ ...form, heading })} />
<ListEditor label={t.editor.fields.points} list={form.list} styleSwitch onchange={(list) => onchange({ ...form, list })} />
<HighlightBox box={form.box} position={form.boxPosition} onchange={(box, boxPosition) => onchange({ ...form, box, boxPosition })} />
<ExtraTexts intro={form.intro} outro={form.outro} onchange={(patch) => onchange({ ...form, ...patch })} />
<NotesField notes={form.notes} onchange={(notes) => onchange({ ...form, notes })} />
