import { describe, expect, it } from 'vitest';
import { courseMoodleLine, formatCode } from './codes.js';
import { accessOf, canRemoveTeacher, copyTargets, countdown, isSelf, sortTeachers, groupByYear, move, parseUnlocked, relativeTime, studentSummary } from './courses.js';
import type { CourseListItem, CourseStudentState, CourseYearInfo } from './types.js';

const year = (id: string, startsOn: string, archived: boolean): CourseYearInfo => ({ id, startsOn, endsOn: startsOn, archived });
const course = (id: string, name: string, schoolYearId: string): CourseListItem => ({
	id, name, subject: 'POS', className: 'X', schoolYearId, studentCount: 1, deckCount: 0, livePresentationId: null
});
const student = (o: Partial<CourseStudentState>): CourseStudentState => ({
	email: 'a@b.c', name: 'A', blocked: false, signedIn: false, lastSeenAt: null, attended: 0, signInMethod: null, source: 'roster', lastName: null, ...o
});

const list = {
	years: [year('2025/26', '2025-09-01', true), year('2026/27', '2026-09-01', false), year('2024/25', '2024-09-01', true)],
	courses: [course('b', 'POS 4B', '2026/27'), course('a', 'POS 3A', '2026/27'), course('c', 'POS 2E', '2025/26')]
};

describe('groupByYear', () => {
	it('puts the current year first, drops empty years and sorts courses by name', () => {
		const g = groupByYear(list);
		expect(g.map((x) => x.year.id)).toEqual(['2026/27', '2025/26']);
		expect(g[0]!.courses.map((c) => c.id)).toEqual(['a', 'b']);
	});
});

describe('copyTargets', () => {
	it('keeps only courses of non-archived years', () => {
		const t = copyTargets(list);
		expect(t).toHaveLength(1);
		expect(t[0]!.courses.map((c) => c.id)).toEqual(['a', 'b']);
	});
});

describe('relativeTime', () => {
	const now = Date.parse('2026-11-29T12:00:00Z');
	it('formats minutes, hours and days', () => {
		expect(relativeTime('2026-11-29T11:59:50Z', now)).toBe('gerade eben');
		expect(relativeTime('2026-11-29T11:45:00Z', now)).toBe('vor 15 Min.');
		expect(relativeTime('2026-11-29T09:00:00Z', now)).toBe('vor 3 Std.');
		expect(relativeTime('2026-11-24T12:00:00Z', now)).toBe('vor 5 Tg.');
	});
});

describe('students', () => {
	it('derives the access state, revoked winning over signed in', () => {
		expect(accessOf(student({ blocked: true, signedIn: true }))).toBe('revoked');
		expect(accessOf(student({ signedIn: true }))).toBe('signed-in');
		expect(accessOf(student({}))).toBe('never');
	});
	it('summarises', () => {
		expect(studentSummary([student({ signedIn: true }), student({}), student({ blocked: true })])).toBe(
			'3 Schüler:innen · 1 angemeldet · 1 nie angemeldet · 1 gesperrt'
		);
	});
});

describe('parseUnlocked', () => {
	it('clamps to the slide count and rejects non-numbers', () => {
		expect(parseUnlocked('5', 10)).toBe(5);
		expect(parseUnlocked('99', 10)).toBe(10);
		expect(parseUnlocked(-3, 10)).toBe(0);
		expect(parseUnlocked('', 10)).toBeNull();
		expect(parseUnlocked('1.5', 10)).toBeNull();
	});
});

describe('move', () => {
	it('swaps neighbours and ignores the edges', () => {
		expect(move([1, 2, 3], 1, -1)).toEqual([2, 1, 3]);
		expect(move([1, 2, 3], 2, 1)).toEqual([1, 2, 3]);
	});
});

describe('courseMoodleLine', () => {
	it('contains the course name, the dashed code and the link', () => {
		const line = courseMoodleLine('POS 3EHIF', 'K7Q2MF');
		expect(line).toContain('POS 3EHIF');
		expect(line).toContain(formatCode('K7Q2MF'));
		expect(line).toContain('?code=K7Q2MF');
	});
});

describe('countdown', () => {
	const now = Date.parse('2026-11-29T09:00:00Z');
	it('shows minutes and seconds', () => {
		expect(countdown('2026-11-29T09:14:05Z', now)).toBe('14:05');
		expect(countdown('2026-11-29T09:00:07Z', now)).toBe('0:07');
	});
	it('rounds a started second up and never goes negative', () => {
		expect(countdown('2026-11-29T09:00:00.400Z', now)).toBe('0:01');
		expect(countdown('2026-11-29T08:59:00Z', now)).toBe('0:00');
	});
});

describe('course teachers', () => {
	const roster = (email: string, name: string | null = null) => ({ email, name, source: 'roster' as const });
	const invited = (email: string, name: string | null = null) => ({ email, name, source: 'invited' as const });

	it('lists roster teachers first, then invited ones, each by name or email', () => {
		const sorted = sortTeachers([invited('a@x.at', 'Anna'), roster('z@x.at', 'Zoe'), roster('m@x.at', 'Max'), invited('b@x.at')]);
		expect(sorted.map((x) => x.email)).toEqual(['m@x.at', 'z@x.at', 'a@x.at', 'b@x.at']);
	});
	it('only lets invited teachers be removed, never in an archived course', () => {
		expect(canRemoveTeacher(invited('a@x.at'), false)).toBe(true);
		expect(canRemoveTeacher(roster('a@x.at'), false)).toBe(false);
		expect(canRemoveTeacher(invited('a@x.at'), true)).toBe(false);
	});
	it('recognises the signed-in teacher regardless of case', () => {
		expect(isSelf({ email: 'Anna@X.at' }, 'anna@x.at')).toBe(true);
		expect(isSelf({ email: 'b@x.at' }, 'anna@x.at')).toBe(false);
		expect(isSelf({ email: 'b@x.at' }, undefined)).toBe(false);
	});
});
