// Pure helpers for the course screens (list grouping, relative times, copy targets).
import { formatDate, formatTime, t } from './i18n/index.svelte.js';
import type { CourseListItem, CourseListResponse, CourseStudentState, CourseYearInfo } from './types.js';

export interface YearGroup {
	year: CourseYearInfo;
	courses: CourseListItem[];
}

/** Current (non-archived) years first, newest first within each half; courses sorted by name. */
export function groupByYear(list: Pick<CourseListResponse, 'years' | 'courses'>): YearGroup[] {
	const years = [...list.years].sort(
		(a, b) => Number(a.archived) - Number(b.archived) || b.startsOn.localeCompare(a.startsOn)
	);
	return years
		.map((year) => ({
			year,
			courses: list.courses
				.filter((c) => c.schoolYearId === year.id)
				.sort((a, b) => a.name.localeCompare(b.name, undefined, { numeric: true }))
		}))
		.filter((g) => g.courses.length > 0);
}

export function courseMeta(c: CourseListItem, archived: boolean): string {
	const parts = [c.subject, t.courses.metaClass(c.className), t.common.students(c.studentCount), t.common.decks(c.deckCount)];
	if (archived) parts.push(t.courses.metaReadOnly);
	return parts.join(' · ');
}

/** "vor 3 Min.", "vor 2 Std.", "vor 5 Tg.", else a date. */
export function relativeTime(iso: string, now: number = Date.now()): string {
	const mins = Math.floor((now - new Date(iso).getTime()) / 60000);
	if (mins < 1) return t.time.justNow;
	if (mins < 60) return t.time.minutesAgo(mins);
	const h = Math.floor(mins / 60);
	if (h < 24) return t.time.hoursAgo(h);
	const d = Math.floor(h / 24);
	return d < 30 ? t.time.daysAgo(d) : formatDate(iso);
}

export type Access = 'revoked' | 'signed-in' | 'never';
export const accessOf = (s: CourseStudentState): Access => (s.blocked ? 'revoked' : s.signedIn ? 'signed-in' : 'never');

export function studentSummary(students: CourseStudentState[]): string {
	const revoked = students.filter((s) => s.blocked).length;
	const signedIn = students.filter((s) => !s.blocked && s.signedIn).length;
	const never = students.length - revoked - signedIn;
	return t.courses.studentSummary(t.common.students(students.length), signedIn, never, revoked);
}

/** Courses in non-archived years, grouped by year, for the copy dialog (the source course is disabled there). */
export function copyTargets(list: Pick<CourseListResponse, 'years' | 'courses'>): YearGroup[] {
	return groupByYear({ years: list.years.filter((y) => !y.archived), courses: list.courses });
}

/** Clamp an unlocked-to input to 0..totalSlides; null when it is not a whole number. */
export function parseUnlocked(raw: string | number, totalSlides: number): number | null {
	const n = typeof raw === 'number' ? raw : Number(raw.trim());
	if (raw === '' || !Number.isInteger(n)) return null;
	return Math.min(Math.max(n, 0), totalSlides);
}

/** Moves item `i` by `delta` positions; returns the same array when it cannot move. */
export function move<T>(items: T[], i: number, delta: -1 | 1): T[] {
	const j = i + delta;
	if (j < 0 || j >= items.length) return items;
	const out = [...items];
	[out[i], out[j]] = [out[j]!, out[i]!];
	return out;
}

/** Time left of a window as "m:ss" (never negative). */
export function countdown(untilIso: string, now: number = Date.now()): string {
	const secs = Math.max(0, Math.ceil((new Date(untilIso).getTime() - now) / 1000));
	return `${Math.floor(secs / 60)}:${String(secs % 60).padStart(2, '0')}`;
}

/** Local clock time of the window end, "09:47". */
export function clockTime(iso: string): string {
	return formatTime(iso);
}

/** Roster teachers first (fixed), then the invited ones; each group by name or email. */
export function sortTeachers<T extends { email: string; name: string | null; source: 'roster' | 'invited' }>(teachers: T[]): T[] {
	const label = (x: T) => x.name ?? x.email;
	return [...teachers].sort(
		(a, b) => Number(a.source === 'invited') - Number(b.source === 'invited') || label(a).localeCompare(label(b), undefined, { sensitivity: 'base' })
	);
}

/** Only invited teachers can be removed, and never in an archived course. */
export const canRemoveTeacher = (teacher: { source: 'roster' | 'invited' }, archived: boolean): boolean => !archived && teacher.source === 'invited';

/** Whether the row is the signed-in teacher (emails compare case-insensitively). */
export const isSelf = (teacher: { email: string }, myEmail: string | null | undefined): boolean =>
	!!myEmail && teacher.email.toLowerCase() === myEmail.toLowerCase();
