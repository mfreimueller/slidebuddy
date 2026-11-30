import { describe, expect, it } from 'vitest';
import { deleteSlide, duplicateSlide, insertSlide, joinDeck, moveSlide, setSlide, splitDeck, splitExerciseSlide } from './index';

const DECK = '---\nmarp: true\n---\n\n# A\n\n---\n\n## B\n\n- b\n\n---\n\n## C\n\n- c\n';
const mds = (text: string) => splitDeck(text).slides.map((s) => s.md);

describe('slide operations', () => {
	it('inserts in the middle, at the start and at the end', () => {
		const p = splitDeck(DECK);
		expect(joinDeck(insertSlide(p, 1, 'bullets'))).toBe(
			'---\nmarp: true\n---\n\n# A\n\n---\n\n## Überschrift\n\n- Erster Punkt\n- Zweiter Punkt\n- Dritter Punkt\n\n---\n\n## B\n\n- b\n\n---\n\n## C\n\n- c\n'
		);
		expect(mds(joinDeck(insertSlide(p, 0, '## Neu')))).toEqual(['## Neu', '# A', '## B\n\n- b', '## C\n\n- c']);
		const end = joinDeck(insertSlide(p, 3, '## Ende'));
		expect(end).toBe(DECK + '\n---\n\n## Ende\n');
		expect(mds(end)).toEqual(['# A', '## B\n\n- b', '## C\n\n- c', '## Ende']);
	});

	it('keeps the other slides byte-identical', () => {
		const out = joinDeck(insertSlide(splitDeck(DECK), 2, 'title'));
		expect(out.startsWith('---\nmarp: true\n---\n\n# A\n\n---\n\n## B\n\n- b\n\n---\n\n')).toBe(true);
		expect(out.endsWith('\n---\n\n## C\n\n- c\n')).toBe(true);
	});

	it('deletes (never the last remaining slide)', () => {
		const p = splitDeck(DECK);
		expect(mds(joinDeck(deleteSlide(p, 1)))).toEqual(['# A', '## C\n\n- c']);
		expect(joinDeck(deleteSlide(p, 2))).toBe('---\nmarp: true\n---\n\n# A\n\n---\n\n## B\n\n- b\n');
		expect(joinDeck(deleteSlide(p, 0))).toBe('---\nmarp: true\n---\n\n## B\n\n- b\n\n---\n\n## C\n\n- c\n');
		const one = splitDeck('# only\n');
		expect(deleteSlide(one, 0)).toBe(one);
	});

	it('moves slides and keeps a clean ending', () => {
		const p = splitDeck(DECK);
		const moved = joinDeck(moveSlide(p, 2, 0));
		expect(mds(moved)).toEqual(['## C\n\n- c', '# A', '## B\n\n- b']);
		expect(moved.endsWith('- b\n')).toBe(true);
		expect(joinDeck(moveSlide(moveSlide(p, 0, 2), 2, 0))).toBe(DECK);
	});

	it('duplicates and edits', () => {
		const p = duplicateSlide(splitDeck(DECK), 1);
		expect(mds(joinDeck(p))).toEqual(['# A', '## B\n\n- b', '## B\n\n- b', '## C\n\n- c']);
		expect(mds(joinDeck(setSlide(p, 0, '# Z')))[0]).toBe('# Z');
	});

	it('works on CRLF decks', () => {
		const crlf = DECK.replace(/\n/g, '\r\n');
		const out = joinDeck(insertSlide(splitDeck(crlf), 1, '## X'));
		expect(out.replace(/\r\n/g, '\n')).toBe(joinDeck(insertSlide(splitDeck(DECK), 1, '## X')));
		expect(out.split('\n').every((l, i, a) => i === a.length - 1 || l.endsWith('\r'))).toBe(true);
	});

	it('works on an empty deck', () => {
		expect(mds(joinDeck(insertSlide(splitDeck(''), 0, '## X')))).toEqual(['## X', '']);
	});
});

describe('splitExerciseSlide', () => {
	const ex = (n: number) => '```exercise\n{"type":"open","title":"t' + n + '","prompt":"p' + n + '"}\n```';
	const deck = (slide: string) => `---\nmarp: true\n---\n\n# A\n\n---\n\n${slide}\n\n---\n\n## C\n\n- c\n`;

	it('gives each exercise its own slide with the same heading and directives; notes stay with the first', () => {
		const text = deck(`<!-- _class: invert -->\n\n## Quiz\n\nIntro\n\n${ex(1)}\n\n${ex(2)}\n\n${ex(3)}\n\n<!-- note -->`);
		const out = joinDeck(splitExerciseSlide(splitDeck(text), 1));
		expect(mds(out)).toEqual([
			'# A',
			`<!-- _class: invert -->\n\n## Quiz\n\nIntro\n\n${ex(1)}\n\n<!-- note -->`,
			`<!-- _class: invert -->\n\n## Quiz\n\n${ex(2)}`,
			`<!-- _class: invert -->\n\n## Quiz\n\n${ex(3)}`,
			'## C\n\n- c'
		]);
		expect(out.startsWith('---\nmarp: true\n---\n\n# A\n\n---\n\n')).toBe(true);
		expect(out.endsWith('\n---\n\n## C\n\n- c\n')).toBe(true);
	});

	it('works on the last slide and keeps the file ending', () => {
		const text = `## Quiz\n\n${ex(1)}\n\n${ex(2)}\n`;
		const out = joinDeck(splitExerciseSlide(splitDeck(text), 0));
		expect(out).toBe(`## Quiz\n\n${ex(1)}\n\n---\n\n## Quiz\n\n${ex(2)}\n`);
	});

	it('is idempotent and leaves other slides alone', () => {
		const text = deck(`## Quiz\n\n${ex(1)}\n\n${ex(2)}`);
		const once = splitExerciseSlide(splitDeck(text), 1);
		expect(joinDeck(splitExerciseSlide(once, 1))).toBe(joinDeck(once));
		expect(joinDeck(splitExerciseSlide(splitDeck(text), 0))).toBe(text);
		expect(joinDeck(splitExerciseSlide(splitDeck(text), 9))).toBe(text);
	});

	it('survives CRLF', () => {
		const text = `## Quiz\n\n${ex(1)}\n\n${ex(2)}\n`.replace(/\n/g, '\r\n');
		const out = joinDeck(splitExerciseSlide(splitDeck(text), 0));
		expect(out).toBe(`## Quiz\n\n${ex(1)}\n\n---\n\n## Quiz\n\n${ex(2)}\n`.replace(/\n/g, '\r\n'));
	});
});
