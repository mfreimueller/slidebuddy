import { describe, expect, it } from 'vitest';
import { joinDeck, splitDeck } from './split';

const roundTrip = (s: string) => expect(joinDeck(splitDeck(s))).toBe(s);

describe('splitDeck / joinDeck', () => {
	it('splits front matter and slides', () => {
		const p = splitDeck('---\nmarp: true\n---\n\n# A\n\n---\n\n## B\n\n- x\n');
		expect(p.frontMatter).toBe('---\nmarp: true\n---\n');
		expect(p.slides.map((s) => s.md)).toEqual(['# A', '## B\n\n- x']);
		expect(p.seps).toEqual(['---\n']);
	});

	it('treats ***, ___ and spaced rules as separators like validate.mjs', () => {
		const p = splitDeck('a\n\n***\n\nb\n\n___\n\nc\n\n- - -\n\nd');
		expect(p.slides.map((s) => s.md)).toEqual(['a', 'b', 'c', 'd']);
	});

	it('ignores --- inside fenced code (backticks and tildes)', () => {
		const text = '# a\n\n```md\n---\n```\n\n~~~\n---\n~~~\n\n---\n\nb\n';
		const p = splitDeck(text);
		expect(p.slides).toHaveLength(2);
		expect(p.slides[0]!.md).toContain('```md\n---\n```');
		roundTrip(text);
	});

	it('is not fooled by a longer outer fence', () => {
		const text = '````md\n```\n---\n```\n````\n\n---\n\nx';
		expect(splitDeck(text).slides).toHaveLength(2);
	});

	it('handles front matter only, empty and whitespace-only input', () => {
		expect(splitDeck('---\ntitle: x\n---\n').slides.map((s) => s.md)).toEqual(['']);
		expect(splitDeck('').slides).toHaveLength(1);
		for (const s of ['', '\n', '   ', '---\ntitle: x\n---\n', '---\ntitle: x\n---', '\n\n\n']) roundTrip(s);
	});

	it('does not treat an unterminated front matter as one', () => {
		const p = splitDeck('---\nfoo\n\nbar');
		expect(p.frontMatter).toBe('');
		expect(p.slides.map((s) => s.md)).toEqual(['', 'foo\n\nbar']);
	});

	it('keeps empty slides and adjacent separators', () => {
		const text = 'a\n---\n---\n\n---\nb';
		expect(splitDeck(text).slides.map((s) => s.md)).toEqual(['a\n---', '', 'b']);
		roundTrip(text);
	});

	it('handles CRLF and exposes LF markdown', () => {
		const text = '---\r\nmarp: true\r\n---\r\n\r\n# A\r\n\r\n---\r\n\r\n## B\r\n';
		const p = splitDeck(text);
		expect(p.eol).toBe('\r\n');
		expect(p.slides.map((s) => s.md)).toEqual(['# A', '## B']);
		roundTrip(text);
	});

	it('round-trips mixed and odd line endings', () => {
		for (const s of ['a\r\n---\nb\r\n', 'a\r---\rb', 'a\r\r\n---\r\r\nb', '# a\n\n---\r\n\nb\n']) roundTrip(s);
	});

	it('round-trips files without trailing newline and with trailing separator', () => {
		for (const s of ['# a\n\n---', '# a\n\n---\n', '# a\n\n---\n\n', 'a  \n', 'a\n\n\n\n---\n\n\n\nb\n\n\n']) roundTrip(s);
	});
});

describe('setext underline vs separator (Marp / markdown-it rules)', () => {
	const count = (s: string) => splitDeck(s).slides.length;

	it('does not split on --- directly under a paragraph line', () => {
		expect(count('text\n---\nB')).toBe(1);
		expect(count('a\nb\n---\nB')).toBe(1);
		expect(count('![a](b.png)\n---\nB')).toBe(1);
		expect(count('a\n--- \nB')).toBe(1);
		roundTrip('a\n---\nb\n');
	});

	it('splits on --- under blocks that are not paragraphs', () => {
		expect(count('## H\n---\nB')).toBe(2);
		expect(count('- a\n---\nB')).toBe(2);
		expect(count('1. a\n---\nB')).toBe(2);
		expect(count('- a\n  b\n---\nB')).toBe(2);
		expect(count('> a\n---\nB')).toBe(2);
		expect(count('```\ncode\n```\n---\nB')).toBe(2);
		expect(count('<!-- c -->\n---\nB')).toBe(2);
		expect(count('<!--\nc\n-->\n---\nB')).toBe(2);
		expect(count('| a | b |\n|---|---|\n| 1 | 2 |\n---\nB')).toBe(2);
		expect(count('    code\n---\nB')).toBe(2);
		expect(count('Title\n=====\n---\nB')).toBe(2);
		expect(count('a\n\n---\nB')).toBe(2);
		expect(count('---\nB')).toBe(2);
	});

	it('splits on *** and ___ and spaced rules even right under a paragraph', () => {
		expect(count('a\n***\nB')).toBe(2);
		expect(count('a\n___\nB')).toBe(2);
		expect(count('a\n- - -\nB')).toBe(2);
		expect(count('***\n---\nB')).toBe(3);
	});

	it('does not split inside an HTML block', () => {
		expect(count('<div>\nx\n</div>\n---\nB')).toBe(1);
		expect(count('<div>\nx\n\n---\n\n</div>')).toBe(2);
	});

	it('treats an indented --- under a paragraph as text', () => {
		expect(count('a\n    ---\nB')).toBe(1);
	});
});
