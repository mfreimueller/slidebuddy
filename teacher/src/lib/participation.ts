// Pure helpers for the participation table, the delete-year notice and the CSV download.
import { formatDate, t } from './i18n/index.svelte.js';
import type { ParticipationLesson } from './types.js';

export type CellTone = 'neutral' | 'correct' | 'partial';
export interface CellView {
	label: string;
	tone: CellTone;
}

/** "abwesend" ("absent"), or "✓ k/n" (correct when all opened runs were answered, partial otherwise); plain "✓" when no run was opened. */
export function participationCell(cell: { present: boolean; answered: number }, runsOpened: number): CellView {
	if (!cell.present) return { label: t.participation.absent, tone: 'neutral' };
	if (runsOpened <= 0) return { label: '✓', tone: 'correct' };
	const k = Math.min(cell.answered, runsOpened);
	return { label: `✓ ${k}/${runsOpened}`, tone: k >= runsOpened ? 'correct' : 'partial' };
}

const MAX_TITLE = 18;

/** "24. Nov. · Intro to SQL" (per locale), the deck title cut to a readable length. */
export function lessonHeader(lesson: Pick<ParticipationLesson, 'startedAt' | 'title'>): string {
	const date = formatDate(lesson.startedAt, { day: 'numeric', month: 'short' });
	const title = lesson.title.length > MAX_TITLE ? `${lesson.title.slice(0, MAX_TITLE - 1).trimEnd()}…` : lesson.title;
	return `${date} · ${title}`;
}

/** Shared parent folder of the roster files ("2025-26"), or null when they have none in common. */
export function commonFolder(files: string[]): string | null {
	if (files.length === 0) return null;
	const dirs = files.map((f) => f.split('/').slice(0, -1));
	const first = dirs[0]!;
	let n = first.length;
	for (const d of dirs) {
		let i = 0;
		while (i < n && i < d.length && d[i] === first[i]) i++;
		n = i;
	}
	return n > 0 ? first.slice(0, n).join('/') : null;
}

/** File name from a Content-Disposition header (filename* wins); null when absent. */
export function filenameFromDisposition(header: string | null): string | null {
	if (!header) return null;
	const star = /filename\*\s*=\s*(?:UTF-8|utf-8)''([^;]+)/.exec(header);
	if (star) {
		try {
			return decodeURIComponent(star[1]!.trim());
		} catch {
			/* fall through to the plain form */
		}
	}
	const plain = /filename\s*=\s*(?:"([^"]*)"|([^;]+))/.exec(header);
	const name = (plain?.[1] ?? plain?.[2])?.trim();
	return name ? name : null;
}
