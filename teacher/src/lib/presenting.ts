import type { ParticipantView, SlideKind, TeacherPresentationState } from './types.js';

/** [1,2,3,5] -> "1–3, 5" */
export function ranges(nums: number[]): string {
	const out: string[] = [];
	let i = 0;
	while (i < nums.length) {
		let j = i;
		while (j + 1 < nums.length && nums[j + 1] === nums[j]! + 1) j++;
		out.push(j > i ? `${nums[i]}–${nums[j]}` : `${nums[i]}`);
		i = j + 1;
	}
	return out.join(', ');
}

/** What students can see right now, in a sentence for the teacher. */
export function visibilityHint(s: TeacherPresentationState, kind: SlideKind | undefined): string {
	const onCurrent = s.studentVisible.includes(s.currentSlide);
	if (s.currentSlide === 1) return 'Students see the title slide with you';
	if (onCurrent && kind === 'exercise') return 'Everyone is on this slide';
	if (onCurrent && kind === 'slide' && s.currentSlide === s.slideCount) {
		return `Students can open slides ${ranges(s.studentVisible)} — the last slide is unlocked too.`;
	}
	const others = s.studentVisible.filter((n) => n !== s.currentSlide);
	const text = others.length ? `Students can open slides ${ranges(others)}.` : 'Students see no slides yet.';
	return onCurrent ? text : `${text} This slide stays on the projector.`;
}

/** The first heading of a slide, as plain text. */
export function slideTitle(html: string, fallback: string): string {
	const el = new DOMParser().parseFromString(html, 'text/html').querySelector('h1, h2, h3');
	return el?.textContent?.trim() || fallback;
}

export function onlineCount(ps: ParticipantView[]): number {
	return ps.filter((p) => p.online && !p.kicked).length;
}

export function activeParticipants(ps: ParticipantView[]): ParticipantView[] {
	return ps.filter((p) => !p.kicked);
}
