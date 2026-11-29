// A small block tokenizer for the Markdown subset the slide forms understand. It is intentionally
// not a full Markdown parser: anything it does not understand becomes an `other` block, which makes
// the slide a Markdown slide.

export interface ListItem {
	text: string;
	/** One nesting level; always bullets. */
	children: string[];
}

export interface ListData {
	ordered: boolean;
	/** First number of an ordered list (ignored for bullets). */
	start: number;
	items: ListItem[];
}

export interface ImageRef {
	src: string;
	/** Everything between `[` and `]` (Marp keywords included) or the `alt` attribute of an `<img>`. */
	alt: string;
	/** `style` attribute of an `<img>` tag, null for the `![]()` syntax. */
	style: string | null;
	html: boolean;
}

export type Align = '' | 'left' | 'center' | 'right';

export interface TableData {
	header: string[];
	/** One entry per column; '' = no alignment (`---`). */
	align: Align[];
	/** Body rows, each with exactly `header.length` cells. Cell text is inline Markdown, `|` unescaped. */
	rows: string[][];
	/** Authored as `| --- | --- |` instead of `|---|---|`; kept so that it round-trips. */
	spaced: boolean;
}

export type Block =
	| { kind: 'comment'; inner: string }
	| { kind: 'heading'; level: number; text: string }
	| { kind: 'fence'; info: string; body: string }
	| { kind: 'div'; raw: string }
	| { kind: 'list'; list: ListData }
	| { kind: 'images'; images: ImageRef[] }
	| { kind: 'table'; table: TableData }
	| { kind: 'para'; text: string }
	| { kind: 'other'; why: string };

const HEADING = /^(#{1,6})[ \t]+(.*?)[ \t]*$/;
const FENCE_OPEN = /^( {0,3})(`{3,}|~{3,})[ \t]*(.*?)[ \t]*$/;
const FENCE_CLOSE = /^ {0,3}(`{3,}|~{3,})[ \t]*$/;
const LIST_LINE = /^( *)([-*+]|\d{1,9}[.)])[ \t]+(\S.*)$/;
const MD_IMAGE = /^!\[([^\]]*)\]\(([^)\s]*)\)$/;
const HTML_IMAGE = /^<img src="([^"]*)"(?: alt="([^"]*)")?(?: style="([^"]*)")?\s*\/?>$/;

const isBlank = (l: string) => l.trim() === '';

function startsBlock(line: string): boolean {
	return (
		HEADING.test(line) ||
		FENCE_OPEN.test(line) ||
		line.startsWith('<!--') ||
		/^<div[\s>]/.test(line) ||
		LIST_LINE.test(line)
	);
}

function parseList(lines: string[]): Block {
	const items: ListItem[] = [];
	let ordered: boolean | null = null;
	let start = 1;
	for (const line of lines) {
		const m = LIST_LINE.exec(line);
		if (!m) return { kind: 'other', why: 'list item with continuation lines' };
		const indent = m[1]!.length;
		const marker = m[2]!;
		const isOrdered = /\d/.test(marker);
		if (indent === 0) {
			if (ordered === null) {
				ordered = isOrdered;
				if (isOrdered) start = parseInt(marker, 10);
			} else if (ordered !== isOrdered) {
				return { kind: 'other', why: 'mixed list kinds' };
			}
			items.push({ text: m[3]!, children: [] });
		} else {
			const parent = items[items.length - 1];
			if (!parent || isOrdered) return { kind: 'other', why: 'unsupported nested list' };
			parent.children.push(m[3]!);
		}
	}
	return { kind: 'list', list: { ordered: ordered ?? false, start, items } };
}

/** Splits `| a | b \\| c |` into ['a', 'b | c']; null without the closing pipe. */
function splitRow(line: string): string[] | null {
	const cells: string[] = [];
	let cur = '';
	for (let i = 1; i < line.length; i++) {
		const c = line[i]!;
		if (c === '\\' && (line[i + 1] === '|' || line[i + 1] === '\\')) {
			cur += line[i + 1] === '|' ? '|' : '\\\\';
			i++;
		} else if (c === '|') {
			cells.push(cur.trim());
			cur = '';
		} else cur += c;
	}
	return cur.trim() === '' ? cells : null;
}

const DELIMITER_CELL = /^(:?)-+(:?)$/;

/** A GFM pipe table with leading and trailing pipes; null for anything else. */
function parseTable(lines: string[]): TableData | null {
	if (lines.length < 2) return null;
	const header = splitRow(lines[0]!);
	const delim = splitRow(lines[1]!);
	if (!header || !delim || header.length === 0 || delim.length !== header.length) return null;
	const align: Align[] = [];
	for (const d of delim) {
		const m = DELIMITER_CELL.exec(d);
		if (!m) return null;
		align.push(m[1] && m[2] ? 'center' : m[1] ? 'left' : m[2] ? 'right' : '');
	}
	const rows: string[][] = [];
	for (const l of lines.slice(2)) {
		const cells = splitRow(l);
		if (!cells || cells.length !== header.length) return null;
		rows.push(cells);
	}
	return { header, align, rows, spaced: lines[1]!.startsWith('| ') };
}

function parseParagraph(lines: string[]): Block {
	if (lines.every((l) => MD_IMAGE.test(l) || HTML_IMAGE.test(l))) {
		const images: ImageRef[] = lines.map((l) => {
			const md = MD_IMAGE.exec(l);
			if (md) return { src: md[2]!, alt: md[1]!, style: null, html: false };
			const h = HTML_IMAGE.exec(l)!;
			return { src: h[1]!, alt: h[2] ?? '', style: h[3] ?? null, html: true };
		});
		return { kind: 'images', images };
	}
	const first = lines[0]!;
	if (lines.some((l) => /^ {4,}\S/.test(l) || /^\t/.test(l))) return { kind: 'other', why: 'indented content' };
	if (lines.some((l) => l.startsWith('|'))) {
		const table = lines.every((l) => l.startsWith('|')) ? parseTable(lines) : null;
		return table ? { kind: 'table', table } : { kind: 'other', why: 'table' };
	}
	if (lines.some((l) => l.startsWith('>'))) return { kind: 'other', why: 'blockquote' };
	if (/^<[a-zA-Z]/.test(first) && !/^<(strong|em|code|a|b|i|br|span)\b/.test(first))
		return { kind: 'other', why: 'custom html' };
	if (lines.some((l) => /^!\[|^<img/.test(l))) return { kind: 'other', why: 'image mixed with text' };
	return { kind: 'para', text: lines.join('\n') };
}

export function tokenize(md: string): Block[] {
	const lines = md.split('\n');
	const blocks: Block[] = [];
	let i = 0;
	while (i < lines.length) {
		const line = lines[i]!;
		if (isBlank(line)) {
			i++;
			continue;
		}
		if (line.startsWith('<!--')) {
			const buf: string[] = [];
			let closed = false;
			while (i < lines.length) {
				buf.push(lines[i]!);
				if (lines[i]!.includes('-->')) {
					closed = true;
					i++;
					break;
				}
				i++;
			}
			const raw = buf.join('\n');
			const m = /^<!--([\s\S]*?)-->$/.exec(raw);
			if (!closed || !m) blocks.push({ kind: 'other', why: 'unterminated or inline comment' });
			else blocks.push({ kind: 'comment', inner: m[1]!.trim() });
			continue;
		}
		const h = HEADING.exec(line);
		if (h) {
			blocks.push({ kind: 'heading', level: h[1]!.length, text: h[2]! });
			i++;
			continue;
		}
		const f = FENCE_OPEN.exec(line);
		if (f) {
			const marker = f[2]!;
			const info = f[3]!;
			if (f[1]!.length > 0 || (marker[0] === '`' && info.includes('`'))) {
				blocks.push({ kind: 'other', why: 'indented or inline fence' });
				i++;
				continue;
			}
			const body: string[] = [];
			let closed = false;
			i++;
			while (i < lines.length) {
				const c = FENCE_CLOSE.exec(lines[i]!);
				if (c && c[1]![0] === marker[0] && c[1]!.length >= marker.length) {
					closed = true;
					i++;
					break;
				}
				body.push(lines[i]!);
				i++;
			}
			if (!closed) blocks.push({ kind: 'other', why: 'unclosed code fence' });
			else blocks.push({ kind: 'fence', info, body: body.join('\n') });
			continue;
		}
		if (/^<div[\s>]/.test(line)) {
			const buf: string[] = [];
			let depth = 0;
			while (i < lines.length) {
				const l = lines[i]!;
				buf.push(l);
				depth += (l.match(/<div[\s>]/g) ?? []).length - (l.match(/<\/div>/g) ?? []).length;
				i++;
				if (depth <= 0) break;
			}
			if (depth !== 0) blocks.push({ kind: 'other', why: 'unbalanced html' });
			else blocks.push({ kind: 'div', raw: buf.join('\n') });
			continue;
		}
		if (LIST_LINE.test(line)) {
			const buf: string[] = [];
			while (i < lines.length && !isBlank(lines[i]!) && (LIST_LINE.test(lines[i]!) || /^ {2,}\S/.test(lines[i]!))) {
				buf.push(lines[i]!);
				i++;
			}
			blocks.push(parseList(buf));
			continue;
		}
		const buf: string[] = [];
		while (i < lines.length && !isBlank(lines[i]!) && (buf.length === 0 || !startsBlock(lines[i]!))) {
			buf.push(lines[i]!);
			i++;
		}
		blocks.push(parseParagraph(buf));
	}
	return blocks;
}

// ---------------------------------------------------------------- serialisation helpers

export function listToMarkdown(list: ListData): string {
	const lines: string[] = [];
	list.items.forEach((item, i) => {
		const marker = list.ordered ? `${list.start + i}.` : '-';
		lines.push(`${marker} ${item.text}`);
		const pad = ' '.repeat(marker.length + 1);
		for (const c of item.children) lines.push(`${pad}- ${c}`);
	});
	return lines.join('\n');
}

export function fenceToMarkdown(info: string, body: string): string {
	let marker = '```';
	while (body.split('\n').some((l) => l.trimStart().startsWith(marker))) marker += '`';
	return `${marker}${info}\n${body === '' ? '' : body + '\n'}${marker}`;
}

const escapeCell = (text: string) => text.replace(/\|/g, '\\|');

export function tableToMarkdown(t: TableData): string {
	const row = (cells: string[]) => `|${cells.map((c) => (c === '' ? ' ' : ` ${escapeCell(c)} `)).join('|')}|`;
	const delim = t.align.map((a) => {
		const d = a === 'center' ? ':---:' : a === 'left' ? ':---' : a === 'right' ? '---:' : '---';
		return t.spaced ? ` ${d} ` : d;
	});
	return [row(t.header), `|${delim.join('|')}|`, ...t.rows.map(row)].join('\n');
}
