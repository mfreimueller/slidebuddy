import type { ListData } from './blocks';
import type { BoxData, Form, SlideForm, SlideType } from './forms';
import { emptyList } from './forms';
import { template, type TemplateKind } from './templates';

interface Core {
	heading: string;
	intro: string;
	outro: string;
	box: BoxData | null;
	boxPosition: 'top' | 'bottom';
	items: ListData[];
}

type SlotsLike = Pick<Core, 'heading' | 'intro' | 'outro' | 'box' | 'boxPosition'>;

const pick = (f: SlotsLike): SlotsLike => ({
	heading: f.heading,
	intro: f.intro,
	outro: f.outro,
	box: f.box,
	boxPosition: f.boxPosition
});

function core(f: SlideForm): Core {
	const none: Core = { heading: '', intro: '', outro: '', box: null, boxPosition: 'top', items: [] };
	switch (f.type) {
		case 'title':
			return { ...none, heading: f.title, intro: f.subtitle };
		case 'bullets':
			return { ...none, ...pick(f), items: f.list.items.length ? [f.list] : [] };
		case 'code':
		case 'image':
			return { ...none, ...pick(f), items: f.list.items.length ? [f.list] : [] };
		case 'table':
			return {
				...none,
				...pick(f),
				items: f.table.rows.length
					? [{ ordered: false, start: 1, items: f.table.rows.map((r) => ({ text: r[0] ?? '', children: [] })) }]
					: []
			};
		case 'twoColumns':
			return { ...none, heading: f.heading, items: [f.left, f.right] };
		case 'exercise':
			return { ...none, heading: f.heading, intro: f.intro };
		case 'background':
			return none;
	}
}

const merge = (lists: ListData[]): ListData => ({
	ordered: lists[0]?.ordered ?? false,
	start: lists[0]?.start ?? 1,
	items: lists.flatMap((l) => l.items)
});

function slotsOf(c: Core, fallbackHeading: string): SlotsLike {
	return { ...pick(c), heading: c.heading || fallbackHeading };
}

/**
 * Converts a form to another type. Heading, intro/outro text, the highlight box, speaker notes and
 * directives carry over; list items carry over between lists and columns; everything else comes
 * from the placeholder template. Returns null when `form` is a Markdown slide (nothing to convert).
 */
export function convertForm(form: Form, target: SlideType): Form | null {
	if (form.type === 'markdown') return null;
	if (form.type === target) return form;
	if (target === 'markdown') return null;
	const c = core(form);
	const t = template(target as TemplateKind);
	const common = { directives: form.directives, notes: form.notes };
	switch (t.type) {
		case 'title':
			return { ...t, ...common, title: c.heading || t.title, subtitle: c.intro };
		case 'bullets':
			return { ...t, ...common, ...slotsOf(c, t.heading), list: c.items.length ? merge(c.items) : t.list };
		case 'code':
		case 'image':
			return {
				...t,
				...common,
				...slotsOf(c, t.heading),
				list: c.items.length ? merge(c.items) : emptyList(),
				listPosition: 'after'
			};
		case 'table': {
			// List items become the first column; the placeholder header and columns stay.
			if (!c.items.length) return { ...t, ...common, ...slotsOf(c, t.heading) };
			const cols = t.table.header.length;
			const rows = merge(c.items).items.map((item) => [item.text, ...Array<string>(cols - 1).fill('')]);
			return { ...t, ...common, ...slotsOf(c, t.heading), table: { ...t.table, rows } };
		}
		case 'twoColumns': {
			let [l, r] = c.items;
			if (l && !r && l.items.length >= 2) {
				// One list: split it over the two columns.
				const half = Math.ceil(l.items.length / 2);
				r = { ...l, ordered: false, start: 1, items: l.items.slice(half) };
				l = { ...l, items: l.items.slice(0, half) };
			}
			const filled = (x: ListData | undefined, fallback: ListData) => (x && x.items.length ? x : fallback);
			return {
				...t,
				...common,
				heading: c.heading || t.heading,
				left: filled(l, t.left),
				right: filled(r, t.right)
			};
		}
		case 'background':
			return { ...t, ...common };
		case 'exercise':
			return { ...t, ...common, heading: c.heading || t.heading, intro: c.intro };
	}
}
