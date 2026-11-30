import {
	fenceToMarkdown,
	listToMarkdown,
	tableToMarkdown,
	tokenize,
	type Block,
	type ImageRef,
	type ListData,
	type TableData
} from './blocks';
import { MAX_EXERCISES_IN_FORM } from './exercises';

export type { Align, ListData, ListItem, TableData } from './blocks';

export type FormType =
	| 'title'
	| 'bullets'
	| 'code'
	| 'image'
	| 'table'
	| 'twoColumns'
	| 'background'
	| 'exercise';
export type SlideType = FormType | 'markdown';

export interface BoxData {
	variant: '' | 'warning' | 'danger';
	/** Inner HTML/Markdown of the `<p>`, may contain `<br>` / `<strong>` and line breaks. */
	text: string;
	/** Inner HTML of boxes that are not a single `<p>` (several paragraphs, lists …); then `text` is ''. */
	rawHtml: string | null;
}

export interface ImageData {
	src: string;
	alt: string;
	/** `600`, `50%`, … (Marp `w:`; or the CSS width of an `<img style>`), '' for none. */
	width: string;
	height: string;
	/** Authored as `<img … style="width:70%">` instead of `![w:… alt](src)`; kept so that it round-trips. */
	html: boolean;
}

export interface ExerciseEntry {
	/** The parsed JSON object of one ```exercise fence. */
	value: Record<string, unknown>;
	/** Original fence text; reused while `value` is unchanged so formatting survives. null for new ones. */
	raw: string | null;
}

interface Common {
	/** Marp directive comments (without `<!--`/`-->`), e.g. `_class: invert`. */
	directives: string[];
	/** Speaker notes: comments that are not directives. */
	notes: string[];
}

interface Slots {
	heading: string;
	/** A highlight box; `boxPosition` says whether it sits below the heading or after the main content. */
	box: BoxData | null;
	boxPosition: 'top' | 'bottom';
	intro: string;
	outro: string;
}

export interface TitleForm extends Common {
	type: 'title';
	title: string;
	subtitle: string;
}
export interface BulletsForm extends Common, Slots {
	type: 'bullets';
	/** May be empty: a text-only slide (heading with paragraphs and/or a highlight box). */
	list: ListData;
}
interface WithList {
	/** An additional list next to the main content; an empty list means none. */
	list: ListData;
	listPosition: 'before' | 'after';
}
export interface CodeForm extends Common, Slots, WithList {
	type: 'code';
	/** The fence info string, normally just the language. */
	language: string;
	code: string;
}
export interface ImageForm extends Common, Slots, WithList {
	type: 'image';
	image: ImageData;
}
export interface TableForm extends Common, Slots {
	type: 'table';
	table: TableData;
}
export interface TwoColumnsForm extends Common {
	type: 'twoColumns';
	heading: string;
	left: ListData;
	right: ListData;
}
export interface BackgroundForm extends Common {
	type: 'background';
	src: string;
	/** Marp keywords after `bg`, e.g. `contain`, `left`, `50%`. */
	options: string;
}
export interface ExerciseForm extends Common {
	type: 'exercise';
	heading: string;
	intro: string;
	exercises: ExerciseEntry[];
}
export interface MarkdownForm {
	type: 'markdown';
	markdown: string;
}

export type SlideForm =
	| TitleForm
	| BulletsForm
	| CodeForm
	| ImageForm
	| TableForm
	| TwoColumnsForm
	| BackgroundForm
	| ExerciseForm;
export type Form = SlideForm | MarkdownForm;

// ------------------------------------------------------------------------------ helpers

const DIRECTIVE =
	/^_?(theme|style|headingDivider|size|math|title|author|description|keywords|url|image|marp|lang|class|paginate|header|footer|backgroundColor|backgroundImage|backgroundPosition|backgroundRepeat|backgroundSize|color|transition)\s*:/;

/** Compares ignoring blank lines at both ends and trailing whitespace of the whole slide. */
export function normalise(md: string): string {
	return md.replace(/^(?:[ \t]*\n)+/, '').replace(/\s+$/, '');
}

export function emptyList(): ListData {
	return { ordered: false, start: 1, items: [] };
}

function boxToMarkdown(box: BoxData): string {
	const cls = box.variant ? `highlight-box ${box.variant}` : 'highlight-box';
	const inner = box.rawHtml ?? `<p>${box.text}</p>`;
	return `<div class="${cls}">\n${inner}\n</div>`;
}

const BOX = /^<div class="highlight-box(?: (warning|danger))?">\n([\s\S]*)\n<\/div>$/;

function parseBox(raw: string): BoxData | null {
	const m = BOX.exec(raw);
	if (!m) return null;
	const variant = (m[1] ?? '') as BoxData['variant'];
	const p = /^<p>([\s\S]*)<\/p>$/.exec(m[2]!);
	if (p && !p[1]!.includes('<p>') && !p[1]!.includes('</p>')) return { variant, text: p[1]!, rawHtml: null };
	return { variant, text: '', rawHtml: m[2]! };
}
const COLUMNS =
	/^<div class="columns">\n<div>\n\n([\s\S]*?)\n\n<\/div>\n<div>\n\n([\s\S]*?)\n\n<\/div>\n<\/div>$/;

function imageToMarkdown(img: ImageData): string {
	if (img.html) {
		const style = [img.width && `width:${img.width}`, img.height && `height:${img.height}`]
			.filter(Boolean)
			.join(';');
		return `<img src="${img.src}"${img.alt ? ` alt="${img.alt}"` : ''}${style ? ` style="${style}"` : ''}>`;
	}
	const words = [img.width && `w:${img.width}`, img.height && `h:${img.height}`, img.alt].filter(Boolean);
	return `![${words.join(' ')}](${img.src})`;
}

function parseImage(ref: ImageRef): ImageData | null {
	if (ref.html) {
		let width = '';
		let height = '';
		if (ref.style !== null) {
			for (const part of ref.style.split(';').filter(Boolean)) {
				const m = /^(width|height):(\S+)$/.exec(part.trim());
				if (!m) return null;
				if (m[1] === 'width') width = m[2]!;
				else height = m[2]!;
			}
		}
		return { src: ref.src, alt: ref.alt, width, height, html: true };
	}
	let width = '';
	let height = '';
	const words = ref.alt.split(' ');
	while (words.length > 0) {
		const m = /^(?:(w|width)|(h|height)):(\S+)$/.exec(words[0]!);
		if (!m) break;
		if (m[1]) width = m[3]!;
		else height = m[3]!;
		words.shift();
	}
	return { src: ref.src, alt: words.join(' '), width, height, html: false };
}

function commentLines(c: Common): { head: string[]; tail: string[] } {
	const wrap = (s: string) => (s.includes('\n') ? `<!--\n${s}\n-->` : `<!-- ${s} -->`);
	return { head: c.directives.map(wrap), tail: c.notes.map(wrap) };
}

// ------------------------------------------------------------------------ serialisation

function slots(
	f: Slots,
	parts: { list?: ListData; listPosition?: 'before' | 'after'; main?: string },
	extraHead: string[] = []
): string[] {
	const out: string[] = [...extraHead];
	const list = parts.list && parts.list.items.length > 0 ? listToMarkdown(parts.list) : null;
	const before = parts.listPosition !== 'after';
	if (f.heading) out.push(`## ${f.heading}`);
	if (f.box && f.boxPosition === 'top') out.push(boxToMarkdown(f.box));
	if (f.intro) out.push(f.intro);
	if (list && (before || parts.main === undefined)) out.push(list);
	if (parts.main !== undefined) out.push(parts.main);
	if (list && !before && parts.main !== undefined) out.push(list);
	if (f.box && f.boxPosition === 'bottom') out.push(boxToMarkdown(f.box));
	if (f.outro) out.push(f.outro);
	return out;
}

export function exerciseToMarkdown(e: ExerciseEntry): string {
	let text: string;
	if (e.raw !== null && sameJson(safeParse(e.raw), e.value)) text = e.raw;
	else text = JSON.stringify(e.value, null, 2);
	return fenceToMarkdown('exercise', text);
}

function safeParse(raw: string): unknown {
	try {
		return JSON.parse(raw);
	} catch {
		return undefined;
	}
}
const sameJson = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b);

/** Canonical serialisation of a form. */
export function fromForm(form: Form): string {
	if (form.type === 'markdown') return form.markdown;
	const { head, tail } = commentLines(form);
	let blocks: string[];
	switch (form.type) {
		case 'title': {
			const lines = [`# ${form.title}`];
			if (form.subtitle) lines.push(`## ${form.subtitle}`);
			blocks = ['<!-- _class: lead -->', ...head, lines.join('\n')];
			break;
		}
		case 'bullets':
			blocks = slots(form, { list: form.list }, head);
			break;
		case 'code':
			blocks = slots(form, { ...form, main: fenceToMarkdown(form.language, form.code) }, head);
			break;
		case 'image':
			blocks = slots(form, { ...form, main: imageToMarkdown(form.image) }, head);
			break;
		case 'table':
			blocks = slots(form, { main: tableToMarkdown(form.table) }, head);
			break;
		case 'twoColumns': {
			const cols = `<div class="columns">\n<div>\n\n${listToMarkdown(form.left)}\n\n</div>\n<div>\n\n${listToMarkdown(form.right)}\n\n</div>\n</div>`;
			blocks = [...head];
			if (form.heading) blocks.push(`## ${form.heading}`);
			blocks.push(cols);
			break;
		}
		case 'background':
			blocks = [...head, `![bg${form.options ? ' ' + form.options : ''}](${form.src})`];
			break;
		case 'exercise':
			blocks = [...head];
			if (form.heading) blocks.push(`## ${form.heading}`);
			if (form.intro) blocks.push(form.intro);
			blocks.push(...form.exercises.map(exerciseToMarkdown));
			break;
	}
	return [...blocks, ...tail].join('\n\n');
}

// --------------------------------------------------------------------------- parsing

type Parsed = { form: SlideForm } | { reason: string };
const fail = (reason: string): { reason: string } => ({ reason });

interface Split {
	common: Common;
	content: Block[];
}

function splitComments(blocks: Block[]): Split | { reason: string } {
	const common: Common = { directives: [], notes: [] };
	const content: Block[] = [];
	for (const b of blocks) {
		if (b.kind === 'comment') (DIRECTIVE.test(b.inner) ? common.directives : common.notes).push(b.inner);
		else content.push(b);
	}
	return { common, content };
}

interface SlotResult {
	slots: Slots;
	list: ListData | null;
	listPosition: 'before' | 'after';
	main: Block | null;
}

/** Heading, [box], [paragraph], [list] / main content in either order, [box], [paragraph]. */
function parseSlots(content: Block[], mainKind: 'fence' | 'images' | 'table' | null): SlotResult | { reason: string } {
	const s: Slots = { heading: '', box: null, boxPosition: 'top', intro: '', outro: '' };
	let list: ListData | null = null;
	let listPosition: 'before' | 'after' = 'before';
	let main: Block | null = null;
	let i = 0;
	const peek = () => content[i];
	const h = peek();
	if (h?.kind === 'heading') {
		if (h.level !== 2) return fail(`heading level ${h.level} (only ## is a form heading)`);
		s.heading = h.text;
		i++;
	}
	const asBox = (blk: Block | undefined): BoxData | null | undefined => {
		if (blk?.kind !== 'div') return undefined;
		return parseBox(blk.raw);
	};
	const takeBox = (position: 'top' | 'bottom'): { reason: string } | undefined => {
		const box = asBox(peek());
		if (box === null) return fail('custom html');
		if (box) {
			if (s.box) return fail('two highlight boxes');
			s.box = box;
			s.boxPosition = position;
			i++;
		}
	};
	let r = takeBox('top');
	if (r) return r;
	if (peek()?.kind === 'para') s.intro = (content[i++] as Extract<Block, { kind: 'para' }>).text;
	for (let n = 0; n < 2; n++) {
		const b = peek();
		if (b?.kind === 'list' && !list) {
			list = b.list;
			listPosition = main ? 'after' : 'before';
			i++;
		} else if (b && mainKind && b.kind === mainKind && !main) {
			main = b;
			i++;
		}
	}
	r = takeBox('bottom');
	if (r) return r;
	if (peek()?.kind === 'para') s.outro = (content[i++] as Extract<Block, { kind: 'para' }>).text;
	if (i < content.length) return fail(`extra content: ${describeBlock(content[i]!)}`);
	return { slots: s, list, listPosition, main };
}

function describeBlock(b: Block): string {
	switch (b.kind) {
		case 'other':
			return b.why;
		case 'div':
			return 'custom html';
		case 'table':
			return 'table';
		case 'images':
			return b.images.length > 1 ? 'several images' : 'image';
		case 'fence':
			return b.info === 'exercise' ? 'exercise' : 'code block';
		case 'list':
			return 'list';
		case 'heading':
			return `heading level ${b.level}`;
		case 'para':
			return 'paragraph';
		case 'comment':
			return 'comment';
	}
}

function parseListBlocks(raw: string): ListData | null {
	const blocks = tokenize(raw);
	if (blocks.length !== 1 || blocks[0]!.kind !== 'list') return null;
	return blocks[0]!.list;
}

function tryParse(md: string): Parsed {
	const blocks = tokenize(md);
	if (blocks.length === 0) return fail('empty');
	const split = splitComments(blocks);
	if ('reason' in split) return split;
	const { common, content } = split;
	if (content.length === 0) return fail('only comments');
	const otherBlock = content.find((b) => b.kind === 'other');
	if (otherBlock && otherBlock.kind === 'other') return fail(otherBlock.why);

	const first = content[0]!;
	const classIdx = common.directives.findIndex((d) => /^_class\s*:\s*lead\s*$/.test(d));

	// background: only ![bg …](path)
	if (content.length === 1 && first.kind === 'images') {
		const img = first.images[0]!;
		if (first.images.length === 1 && !img.html && /^bg(\s|$)/.test(img.alt)) {
			return {
				form: {
					type: 'background',
					...common,
					src: img.src,
					options: img.alt.replace(/^bg\s*/, '')
				}
			};
		}
	}

	// title
	if (classIdx >= 0 && first.kind === 'heading' && first.level === 1) {
		const second = content[1];
		const okSecond = !second || (second.kind === 'heading' && second.level === 2);
		if (okSecond && content.length <= 2) {
			const directives = common.directives.filter((_, i) => i !== classIdx);
			return {
				form: {
					type: 'title',
					directives,
					notes: common.notes,
					title: first.text,
					subtitle: second && second.kind === 'heading' ? second.text : ''
				}
			};
		}
		return fail('title slide with extra content');
	}

	// exercise
	if (content.some((b) => b.kind === 'fence' && b.info === 'exercise')) {
		let i = 0;
		let heading = '';
		let intro = '';
		if (content[i]?.kind === 'heading') {
			const h = content[i] as Extract<Block, { kind: 'heading' }>;
			if (h.level !== 2) return fail(`heading level ${h.level} (only ## is a form heading)`);
			heading = h.text;
			i++;
		}
		if (content[i]?.kind === 'para') {
			intro = (content[i] as Extract<Block, { kind: 'para' }>).text;
			i++;
		}
		const exercises: ExerciseEntry[] = [];
		for (; i < content.length; i++) {
			const b = content[i]!;
			if (b.kind !== 'fence' || b.info !== 'exercise') return fail(`exercise slide with ${describeBlock(b)}`);
			let value: unknown;
			try {
				value = JSON.parse(b.body);
			} catch {
				return fail('exercise JSON invalid');
			}
			if (!value || typeof value !== 'object' || Array.isArray(value)) return fail('exercise JSON invalid');
			exercises.push({ value: value as Record<string, unknown>, raw: b.body });
		}
		if (exercises.length > MAX_EXERCISES_IN_FORM) return fail('more than 3 exercises');
		return { form: { type: 'exercise', ...common, heading, intro, exercises } };
	}

	// two columns
	{
		const h = first.kind === 'heading' ? 1 : 0;
		const div = content[h];
		if (div?.kind === 'div' && content.length === h + 1 && div.raw.startsWith('<div class="columns">')) {
			const m = COLUMNS.exec(div.raw);
			const left = m && parseListBlocks(m[1]!);
			const right = m && parseListBlocks(m[2]!);
			if (!left || !right) return fail('columns in an unsupported shape');
			let heading = '';
			if (first.kind === 'heading') {
				if (first.level !== 2) return fail(`heading level ${first.level} (only ## is a form heading)`);
				heading = first.text;
			}
			return { form: { type: 'twoColumns', ...common, heading, left, right } };
		}
	}

	// code / image / bullets share the slot layout
	const fences = content.filter((b) => b.kind === 'fence').length;
	const imgs = content.filter((b) => b.kind === 'images').length;
	const tables = content.filter((b) => b.kind === 'table').length;
	if (tables > 1) return fail('several tables');
	if (tables && (fences || imgs)) return fail('table with code block or image');
	if (fences > 1) return fail('several code blocks');
	if (fences && imgs) return fail('code block and image');
	const mainKind = fences ? 'fence' : imgs ? 'images' : tables ? 'table' : null;
	const r = parseSlots(content, mainKind);
	if ('reason' in r) return r;
	const { slots: sl, list, listPosition, main } = r;
	const extra = { list: list ?? emptyList(), listPosition };
	if (main?.kind === 'table') {
		if (list) return fail('table with list');
		return { form: { type: 'table', ...common, ...sl, table: main.table } };
	}
	if (main?.kind === 'fence')
		return { form: { type: 'code', ...common, ...sl, ...extra, language: main.info, code: main.body } };
	if (main?.kind === 'images') {
		if (main.images.length !== 1) return fail('several images');
		const image = parseImage(main.images[0]!);
		if (!image) return fail('image style not supported');
		if (!image.html && /^bg(\s|$)/.test(image.alt)) return fail('background image mixed with other content');
		return { form: { type: 'image', ...common, ...sl, ...extra, image } };
	}
	if (!list && !sl.box && !sl.intro && !sl.outro) return fail('heading only');
	return { form: { type: 'bullets', ...common, ...sl, list: list ?? emptyList() } };
}

export interface Analysis {
	/** The form, or a Markdown form when the slide is not (losslessly) a form. */
	form: Form;
	/** Why the slide is a Markdown slide; null for real forms. */
	reason: string | null;
}

function firstDiff(a: string, b: string): string {
	const la = a.split('\n');
	const lb = b.split('\n');
	for (let i = 0; i < Math.max(la.length, lb.length); i++) {
		if (la[i] !== lb[i]) return `line ${i + 1}: "${la[i] ?? ''}" vs canonical "${lb[i] ?? ''}"`;
	}
	return '';
}

/** Parses a slide and applies the round-trip rule. */
export function analyze(md: string): Analysis {
	const parsed = tryParse(md);
	if ('reason' in parsed) return { form: { type: 'markdown', markdown: md }, reason: parsed.reason };
	const back = fromForm(parsed.form);
	if (normalise(back) !== normalise(md)) {
		return {
			form: { type: 'markdown', markdown: md },
			reason: `style differs from the canonical form (${firstDiff(normalise(md), normalise(back))})`
		};
	}
	return { form: parsed.form, reason: null };
}

export function classify(md: string): SlideType {
	return analyze(md).form.type;
}

export function toForm(md: string): Form {
	return analyze(md).form;
}

/** Why `md` is not offered as a form; null when it is one. */
export function fallbackReason(md: string): string | null {
	return analyze(md).reason;
}
