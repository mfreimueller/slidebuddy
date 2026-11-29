import { describe, expect, it } from 'vitest';
import { commonFolder, filenameFromDisposition, lessonHeader, participationCell } from './participation.js';

describe('participationCell', () => {
	it('marks absent students neutral', () => {
		expect(participationCell({ present: false, answered: 0 }, 3)).toEqual({ label: 'abwesend', tone: 'neutral' });
	});
	it('is correct when every opened run was answered', () => {
		expect(participationCell({ present: true, answered: 2 }, 2)).toEqual({ label: '✓ 2/2', tone: 'correct' });
	});
	it('is partial otherwise', () => {
		expect(participationCell({ present: true, answered: 0 }, 1)).toEqual({ label: '✓ 0/1', tone: 'partial' });
		expect(participationCell({ present: true, answered: 2 }, 3).tone).toBe('partial');
	});
	it('shows a plain tick when no run was opened', () => {
		expect(participationCell({ present: true, answered: 0 }, 0)).toEqual({ label: '✓', tone: 'correct' });
	});
});

describe('lessonHeader', () => {
	it('joins day, month and deck title', () => {
		const h = lessonHeader({ startedAt: '2026-11-24T10:00:00', title: 'SQL basics' });
		expect(h).toBe('24. Nov. · SQL basics');
	});
	it('shortens long titles', () => {
		const h = lessonHeader({ startedAt: '2026-11-03T10:00:00', title: 'Introduction to relational databases' });
		expect(h.endsWith('…')).toBe(true);
		expect(h.length).toBeLessThan(30);
	});
});

describe('commonFolder', () => {
	it('returns the shared folder', () => {
		expect(commonFolder(['2025-26/a.json', '2025-26/b.json'])).toBe('2025-26');
		expect(commonFolder(['school/2025-26/a.json', 'school/2025-26/sub/b.json'])).toBe('school/2025-26');
	});
	it('returns null without a shared folder', () => {
		expect(commonFolder(['a.json', 'b.json'])).toBeNull();
		expect(commonFolder(['x/a.json', 'y/b.json'])).toBeNull();
		expect(commonFolder([])).toBeNull();
	});
});

describe('filenameFromDisposition', () => {
	it('reads a quoted filename', () => {
		expect(filenameFromDisposition('attachment; filename="POS 3EHIF participation.csv"')).toBe('POS 3EHIF participation.csv');
	});
	it('prefers the encoded filename*', () => {
		expect(filenameFromDisposition(`attachment; filename="x.csv"; filename*=UTF-8''POS%20%C3%9Cbung.csv`)).toBe('POS Übung.csv');
	});
	it('reads an unquoted filename and handles absence', () => {
		expect(filenameFromDisposition('attachment; filename=a.csv')).toBe('a.csv');
		expect(filenameFromDisposition(null)).toBeNull();
		expect(filenameFromDisposition('inline')).toBeNull();
	});
});
