// Splitting a Marp deck into front matter + authoring slides and joining it back byte-identically.
// The separator rules deliberately mirror .claude/skills/create-deck-exercises/validate.mjs and
// the server's Marp rendering: a line of 3+ `-`, `*` or `_` (optionally space separated) outside
// fenced code blocks; a leading front matter block is not a separator.

export interface SlideSource {
	/** Blank lines before the content (kept so that join is byte-identical). */
	lead: string;
	/** The slide Markdown without surrounding blank lines, LF line endings. */
	md: string;
	/** Line ending(s) and blank lines after the content. */
	trail: string;
}

export interface DeckParts {
	/** Line ending of the original file; `md` fields always use `\n` internally. */
	eol: '\n' | '\r\n';
	/** Raw front matter block including delimiters and the line ending after the closing one ('' if none). */
	frontMatter: string;
	slides: SlideSource[];
	/** Raw separator lines (with their line ending); `seps.length === slides.length - 1`. */
	seps: string[];
}

const SEPARATOR = /^ {0,3}([-*_])( ?\1){2,}\s*$/;
const FRONT_MATTER_OPEN = /^---\s*$/;
const FRONT_MATTER_CLOSE = /^(---|\.\.\.)\s*$/;
const FENCE_OPEN = /^ {0,3}(`{3,}|~{3,})\s*([^`\s]*)/;
const FENCE_CLOSE = /^ {0,3}(`{3,}|~{3,})\s*$/;

export const DEFAULT_SEPARATOR = '---\n';

interface Line {
	start: number;
	end: number; // exclusive, without the line ending
	next: number; // start of the next line
}

function lineList(text: string): Line[] {
	const lines: Line[] = [];
	let pos = 0;
	while (pos < text.length) {
		const nl = text.indexOf('\n', pos);
		if (nl === -1) {
			lines.push({ start: pos, end: text.length, next: text.length });
			break;
		}
		lines.push({ start: pos, end: nl, next: nl + 1 });
		pos = nl + 1;
	}
	return lines;
}

function isUniformCrlf(text: string): boolean {
	let seen = false;
	for (let i = text.indexOf('\n'); i !== -1; i = text.indexOf('\n', i + 1)) {
		if (i === 0 || text[i - 1] !== '\r') return false;
		seen = true;
	}
	return seen;
}

function splitSegment(seg: string): SlideSource {
	const lead = /^(?:[ \t]*\n)*/.exec(seg)![0];
	const rest = seg.slice(lead.length);
	const trail = /(?:\n[ \t]*)*$/.exec(rest)![0];
	return { lead, md: rest.slice(0, rest.length - trail.length), trail };
}

export function splitDeck(markdown: string): DeckParts {
	const crlf = isUniformCrlf(markdown);
	const text = crlf ? markdown.replace(/\r\n/g, '\n') : markdown;
	const lines = lineList(text);
	const lineText = (l: Line) => text.slice(l.start, l.end);

	let i = 0;
	let frontMatter = '';
	if (lines.length > 0 && FRONT_MATTER_OPEN.test(lineText(lines[0]!))) {
		let end = 1;
		while (end < lines.length && !FRONT_MATTER_CLOSE.test(lineText(lines[end]!))) end++;
		if (end < lines.length) {
			frontMatter = text.slice(0, lines[end]!.next);
			i = end + 1;
		}
	}

	const segments: string[] = [];
	const seps: string[] = [];
	let segStart = frontMatter.length;
	let fence: { char: string; len: number } | null = null;
	for (; i < lines.length; i++) {
		const line = lines[i]!;
		const s = lineText(line);
		if (fence) {
			const close = FENCE_CLOSE.exec(s);
			if (close && close[1]![0] === fence.char && close[1]!.length >= fence.len) fence = null;
			continue;
		}
		const open = FENCE_OPEN.exec(s);
		if (open) {
			fence = { char: open[1]![0]!, len: open[1]!.length };
			continue;
		}
		if (SEPARATOR.test(s)) {
			segments.push(text.slice(segStart, line.start));
			seps.push(text.slice(line.start, line.next));
			segStart = line.next;
		}
	}
	segments.push(text.slice(segStart));

	return {
		eol: crlf ? '\r\n' : '\n',
		frontMatter,
		slides: segments.map(splitSegment),
		seps
	};
}

export function joinDeck(parts: DeckParts): string {
	let out = parts.frontMatter;
	parts.slides.forEach((s, i) => {
		out += s.lead + s.md + s.trail + (parts.seps[i] ?? '');
	});
	return parts.eol === '\r\n' ? out.replace(/\n/g, '\r\n') : out;
}

/** The Markdown of every authoring slide (same order as `parts.slides`). */
export function slideMarkdowns(parts: DeckParts): string[] {
	return parts.slides.map((s) => s.md);
}
