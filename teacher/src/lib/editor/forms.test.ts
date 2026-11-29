import { describe, expect, it } from 'vitest';
import { analyze, classify, convertForm, fallbackReason, fromForm, template, toForm, TEMPLATE_KINDS } from './index';
import type { Form, SlideType } from './index';

const roundTrips = (md: string) => expect(fromForm(toForm(md))).toBe(md);

const TITLE = '<!-- _class: lead -->\n\n# 21 - UML\n## POS - 1xHIF';
const BULLETS = '## Agenda\n\n- Eins\n- Zwei\n  - Unter\n- Drei';
const NUMBERED = '## Schritte\n\n3. Dritter\n4. Vierter';
const BOX = '## Hinweis\n\n<div class="highlight-box warning">\n<p>Achtung!</p>\n</div>\n\n- a\n- b\n\nSchluss.';
const CODE = '## Beispiel\n\nEin Satz.\n\n```java\nint x = 5;\n```\n\nDanach.';
const IMAGE = '## Bild\n\n![w:600 Beschreibung](images/a.png)\n\nUnterschrift';
const IMAGE_HTML = '## Bild\n\n<img src="puml/a.png" alt="A" style="width:70%">';
const COLUMNS =
	'## Vergleich\n\n<div class="columns">\n<div>\n\n- a\n- b\n\n</div>\n<div>\n\n1. c\n2. d\n\n</div>\n</div>';
const TABLE_MD = '## Typen\n\n| Typ | Größe |\n|---|---|\n| `int` | 4 Byte |\n| `boolean` | 1 Bit |';
const TABLE_SPACED = '## Typen\n\n| Typ | Größe |\n| --- | --- |\n| int | 4 |';
const BG = '![bg contain](meme.jpg)';
const EXERCISE =
	'## Quiz\n\n```exercise\n{\n  "type": "text",\n  "title": "T",\n  "prompt": "P",\n  "accepted": ["x"]\n}\n```';

describe('classify', () => {
	const cases: [string, SlideType][] = [
		[TITLE, 'title'],
		[BULLETS, 'bullets'],
		[NUMBERED, 'bullets'],
		[BOX, 'bullets'],
		[CODE, 'code'],
		[IMAGE, 'image'],
		[IMAGE_HTML, 'image'],
		[COLUMNS, 'twoColumns'],
		[TABLE_MD, 'table'],
		[TABLE_SPACED, 'table'],
		[BG, 'background'],
		[EXERCISE, 'exercise']
	];
	for (const [md, type] of cases) {
		it(`${type}: ${md.split('\n')[0]}`, () => {
			expect(classify(md)).toBe(type);
			roundTrips(md);
		});
	}

	it('reads the form fields', () => {
		const t = toForm(TITLE);
		expect(t).toMatchObject({ type: 'title', title: '21 - UML', subtitle: 'POS - 1xHIF', directives: [] });
		const n = toForm(NUMBERED);
		expect(n).toMatchObject({ type: 'bullets', list: { ordered: true, start: 3 } });
		const b = toForm(BOX);
		expect(b).toMatchObject({ box: { variant: 'warning', text: 'Achtung!' }, boxPosition: 'top', outro: 'Schluss.' });
		const i = toForm(IMAGE);
		expect(i).toMatchObject({ image: { src: 'images/a.png', alt: 'Beschreibung', width: '600' }, outro: 'Unterschrift' });
		expect(toForm(BG)).toMatchObject({ type: 'background', src: 'meme.jpg', options: 'contain' });
	});

	it('keeps speaker notes and extra directives', () => {
		const md = '<!-- _class: invert -->\n\n## Summary\n\n- a\n\n<!-- Das sagen wir laut -->';
		const f = toForm(md);
		expect(f).toMatchObject({ type: 'bullets', directives: ['_class: invert'], notes: ['Das sagen wir laut'] });
		roundTrips(md);
	});

	it('supports text-only slides, list+code and a highlight box with several paragraphs', () => {
		for (const md of [
			'## Aktivität\n\n<div class="highlight-box">\n<p>Macht das.</p>\n</div>',
			'## Text\n\nErster Absatz.\n\nZweiter Absatz.',
			'## Datentyp\n\n- a\n- b\n\n```java\nboolean b;\n```',
			'## Syntax\n\n```java\nwhile (x) {}\n```\n\n- a',
			'## Note\n\n<div class="highlight-box">\n<p>A</p>\n<p>B</p>\n</div>'
		]) {
			expect(classify(md), md).not.toBe('markdown');
			roundTrips(md);
		}
	});

	it('falls back to markdown with a reason', () => {
		const cases: [string, RegExp][] = [
			['## T\n\n| a | b\n|---|---\n| 1 | 2', /^table$/],
			['## T\n\n| a | b |\n|---|---|\n| 1 |', /^table$/],
			['## T\n\n| a |\n|---|\n| 1 |\n\n| b |\n|---|\n| 2 |', /several tables/],
			['## T\n\n| a |\n|---|\n| 1 |\n\n```x\n1\n```', /table with code/],
			['## T\n\n- l\n\n| a |\n|---|\n| 1 |', /table with list/],
			['## T\n\n| a |\n| ----- |\n| 1 |', /style differs/],
			['## T\n\n<table><tr><td>x</td></tr></table>', /custom html/],
			['## T\n\n> quote', /blockquote/],
			['## T\n\n```a\n1\n```\n\n```b\n2\n```', /several code/],
			['', /empty/],
			['# Nicht lead\n\n- a', /heading level 1/],
			['## T\n\n* star\n* list', /style differs/],
			['## T\n\n- a\n\n\n- b', /./],
			['## Nur Überschrift', /heading only/]
		];
		for (const [md, re] of cases) {
			expect(classify(md), md).toBe('markdown');
			expect(fallbackReason(md)).toMatch(re);
			expect(fromForm(toForm(md))).toBe(md);
		}
	});

	it('only offers a form if the round trip is exact (modulo trailing whitespace)', () => {
		expect(classify('## T\n\n- a\n- b\n\n\n')).toBe('bullets');
		expect(classify('## T\n- a')).toBe('markdown'); // missing blank line
		expect(classify('##  T\n\n- a')).toBe('markdown'); // extra space would be rewritten
	});
});

describe('exercises', () => {
	it('keeps the original formatting while untouched and pretty prints edits', () => {
		const inline =
			'```exercise\n{ "type": "text", "title": "T", "prompt": "P", "accepted": ["a"] }\n```';
		const f = toForm(inline);
		expect(f.type).toBe('exercise');
		roundTrips(inline);
		if (f.type === 'exercise') {
			f.exercises[0]!.value = { ...f.exercises[0]!.value, accepted: ['a', 'b'] };
			expect(fromForm(f)).toBe(
				'```exercise\n{\n  "type": "text",\n  "title": "T",\n  "prompt": "P",\n  "accepted": [\n    "a",\n    "b"\n  ]\n}\n```'
			);
		}
	});

	it('supports 1-3 exercises, rejects 4 and invalid JSON', () => {
		const ex = (n: number) => '```exercise\n{"type":"open","title":"t' + n + '","prompt":"p"}\n```';
		expect(classify(`## E\n\n${ex(1)}\n\n${ex(2)}\n\n${ex(3)}`)).toBe('exercise');
		expect(fallbackReason(`## E\n\n${ex(1)}\n\n${ex(2)}\n\n${ex(3)}\n\n${ex(4)}`)).toMatch(/more than 3/);
		expect(fallbackReason('```exercise\n{ nope }\n```')).toMatch(/JSON/);
	});

	it('allows an intro paragraph and a missing heading', () => {
		const md = 'Alle zusammen.\n\n```exercise\n{"type":"open","title":"t","prompt":"p"}\n```';
		expect(classify(md)).toBe('exercise');
		roundTrips(md);
	});
});

describe('canonical serialisation of edits', () => {
	it('writes the canonical style', () => {
		const f = toForm(BULLETS);
		if (f.type !== 'bullets') throw new Error();
		f.list.items.push({ text: 'Vier', children: ['x'] });
		f.box = { variant: 'danger', text: 'Boom', rawHtml: null };
		f.boxPosition = 'bottom';
		expect(fromForm(f)).toBe(
			'## Agenda\n\n- Eins\n- Zwei\n  - Unter\n- Drei\n- Vier\n  - x\n\n<div class="highlight-box danger">\n<p>Boom</p>\n</div>'
		);
	});

	it('uses a longer fence when the code contains one', () => {
		const f = template('code');
		if (f.type !== 'code') throw new Error();
		f.code = '```\ninner\n```';
		const md = fromForm(f);
		expect(md).toContain('````java');
		expect(classify(md)).toBe('code');
		expect(toForm(md)).toMatchObject({ code: '```\ninner\n```' });
	});

	it('indents nested bullets under numbered items by the marker width', () => {
		const f = toForm('## x\n\n9. a\n   - b\n10. c');
		expect(fromForm(f)).toBe('## x\n\n9. a\n   - b\n10. c');
	});
});

describe('templates', () => {
	it('every template is a form that round-trips', () => {
		expect(TEMPLATE_KINDS).toHaveLength(9);
		for (const kind of TEMPLATE_KINDS) {
			const f = template(kind);
			const md = fromForm(f);
			const back = analyze(md);
			expect(back.reason, `${kind}: ${md}`).toBeNull();
			expect(back.form.type).toBe(f.type);
		}
	});
	it('uses German placeholder texts', () => {
		expect(fromForm(template('bullets'))).toBe('## Überschrift\n\n- Erster Punkt\n- Zweiter Punkt\n- Dritter Punkt');
	});
});

describe('convertForm', () => {
	it('carries heading and text over', () => {
		const f = toForm(BOX);
		const code = convertForm(f, 'code') as Form;
		expect(code).toMatchObject({ type: 'code', heading: 'Hinweis', outro: 'Schluss.', box: { text: 'Achtung!' } });
		expect(code && analyze(fromForm(code)).reason).toBeNull();
		const cols = convertForm(f, 'twoColumns');
		expect(cols).toMatchObject({ type: 'twoColumns', heading: 'Hinweis' });
		expect((cols as { left: { items: unknown[] } }).left.items).toHaveLength(1);
	});
	it('converts title <-> bullets and every pair gives a valid form', () => {
		const types: SlideType[] = ['title', 'bullets', 'code', 'image', 'table', 'twoColumns', 'background', 'exercise'];
		for (const a of types) {
			for (const b of types) {
				const src = template(a === 'bullets' ? 'bullets' : (a as never));
				const out = convertForm(src, b);
				expect(out?.type).toBe(b);
				expect(analyze(fromForm(out!)).reason, `${a}->${b}`).toBeNull();
			}
		}
		expect(convertForm(toForm('## T\n\n| a |\n|---|\n'), 'bullets')).toMatchObject({ type: 'bullets' }); // a table form now
		expect(convertForm(toForm('## T\n\n| a |\n| b | c'), 'bullets')).toBeNull(); // markdown slide
	});
});

describe('table form', () => {
	const tbl = (md: string) => {
		const f = toForm(md);
		if (f.type !== 'table') throw new Error(`not a table: ${fallbackReason(md)}`);
		return f;
	};

	it('reads header, rows and the intro/box/outro slots', () => {
		const md =
			'## Typen\n\nEinleitung\n\n| Typ | Größe |\n|---|---|\n| int | 4 |\n\n<div class="highlight-box">\n<p>Merke</p>\n</div>\n\nSchluss';
		const f = tbl(md);
		expect(f).toMatchObject({
			heading: 'Typen',
			intro: 'Einleitung',
			outro: 'Schluss',
			box: { text: 'Merke' },
			boxPosition: 'bottom',
			table: { header: ['Typ', 'Größe'], rows: [['int', '4']], spaced: false }
		});
		roundTrips(md);
		roundTrips('## T\n\n<div class="highlight-box">\n<p>Oben</p>\n</div>\n\n| a |\n|---|\n| 1 |');
	});

	it('reads and writes column alignment', () => {
		const md = '## T\n\n| a | b | c | d |\n|:---|:---:|---:|---|\n| 1 | 2 | 3 | 4 |';
		expect(tbl(md).table.align).toEqual(['left', 'center', 'right', '']);
		roundTrips(md);
		const spaced = '## T\n\n| a | b |\n| :--- | ---: |\n| 1 | 2 |';
		expect(tbl(spaced).table).toMatchObject({ align: ['left', 'right'], spaced: true });
		roundTrips(spaced);
	});

	it('handles empty cells, escaped pipes and inline code with a pipe', () => {
		const md = '## T\n\n| | `a \\| b` | x \\| y |\n|---|---|---|\n| | **fett** | |';
		const f = tbl(md);
		expect(f.table.header).toEqual(['', '`a | b`', 'x | y']);
		expect(f.table.rows).toEqual([['', '**fett**', '']]);
		roundTrips(md);
		f.table.rows[0]![0] = 'p|q';
		expect(fromForm(f)).toContain('| p\\|q | **fett** | |');
	});

	it('keeps a double backslash before a delimiter', () => {
		const md = '## T\n\n| a\\\\ | b |\n|---|---|\n| 1 | 2 |';
		expect(tbl(md).table.header).toEqual(['a\\\\', 'b']);
		roundTrips(md);
	});

	it('accepts a header-only table', () => {
		const md = '## T\n\n| a | b |\n|---|---|';
		expect(tbl(md).table.rows).toEqual([]);
		roundTrips(md);
	});

	it('writes the canonical compact style for edits', () => {
		const f = template('table');
		expect(fromForm(f)).toBe(
			'## Überschrift\n\n| Spalte 1 | Spalte 2 | Spalte 3 |\n|---|---|---|\n| Zelle | Zelle | Zelle |\n| Zelle | Zelle | Zelle |'
		);
	});

	it('converts to and from bullets through the first column', () => {
		const b = convertForm(toForm(BULLETS), 'table');
		if (b?.type !== 'table') throw new Error();
		expect(b.heading).toBe('Agenda');
		expect(b.table.header).toHaveLength(3);
		expect(b.table.rows.map((r) => r[0])).toEqual(['Eins', 'Zwei', 'Drei']);
		expect(b.table.rows[0]).toHaveLength(3);
		expect(analyze(fromForm(b)).reason).toBeNull();
		const back = convertForm(b, 'bullets');
		expect(back).toMatchObject({ type: 'bullets', heading: 'Agenda' });
		expect((back as { list: { items: { text: string }[] } }).list.items.map((i) => i.text)).toEqual(['Eins', 'Zwei', 'Drei']);
		const keep = convertForm(toForm('## T\n\n| a |\n|---|'), 'table');
		expect(keep).toMatchObject({ type: 'table' });
	});
});
