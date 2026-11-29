import { emptyList, type ListData, type SlideForm } from './forms';

export type TemplateKind =
	| 'title'
	| 'bullets'
	| 'numbered'
	| 'code'
	| 'image'
	| 'table'
	| 'twoColumns'
	| 'background'
	| 'exercise';

export const TEMPLATE_KINDS: TemplateKind[] = [
	'title',
	'bullets',
	'numbered',
	'code',
	'image',
	'table',
	'twoColumns',
	'background',
	'exercise'
];

function items(texts: string[], ordered = false): ListData {
	return { ordered, start: 1, items: texts.map((text) => ({ text, children: [] })) };
}

const base = { directives: [] as string[], notes: [] as string[] };
const slots = { heading: 'Überschrift', box: null, boxPosition: 'top' as const, intro: '', outro: '' };

/** A fresh form with German placeholder texts (a new object on every call). */
export function template(kind: TemplateKind): SlideForm {
	switch (kind) {
		case 'title':
			return { type: 'title', ...base, title: 'Titel', subtitle: 'Untertitel' };
		case 'bullets':
			return {
				type: 'bullets',
				...base,
				...slots,
				list: items(['Erster Punkt', 'Zweiter Punkt', 'Dritter Punkt'])
			};
		case 'numbered':
			return {
				type: 'bullets',
				...base,
				...slots,
				list: items(['Erster Schritt', 'Zweiter Schritt', 'Dritter Schritt'], true)
			};
		case 'code':
			return {
				type: 'code',
				...base,
				...slots,
				list: emptyList(),
				listPosition: 'before' as const,
				language: 'java',
				code: '// Code hier einfügen'
			};
		case 'image':
			return {
				type: 'image',
				...base,
				...slots,
				list: emptyList(),
				listPosition: 'before' as const,
				image: { src: '', alt: 'Bildbeschreibung', width: '', height: '', html: false }
			};
		case 'table':
			return {
				type: 'table',
				...base,
				...slots,
				table: {
					header: ['Spalte 1', 'Spalte 2', 'Spalte 3'],
					align: ['', '', ''],
					rows: [
						['Zelle', 'Zelle', 'Zelle'],
						['Zelle', 'Zelle', 'Zelle']
					],
					spaced: false
				}
			};
		case 'twoColumns':
			return {
				type: 'twoColumns',
				...base,
				heading: 'Überschrift',
				left: items(['Erster Punkt', 'Zweiter Punkt']),
				right: items(['Erster Punkt', 'Zweiter Punkt'])
			};
		case 'background':
			return { type: 'background', ...base, src: '', options: 'contain' };
		case 'exercise':
			return {
				type: 'exercise',
				...base,
				heading: 'Übung',
				intro: '',
				exercises: [
					{
						value: {
							type: 'mc',
							title: 'Frage',
							question: 'Wie lautet die Frage?',
							options: ['Erste Antwort', 'Zweite Antwort'],
							correctIndex: 0
						},
						raw: null
					}
				]
			};
	}
}
