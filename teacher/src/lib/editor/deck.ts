import { joinDeck, splitDeck, DEFAULT_SEPARATOR, type DeckParts, type SlideSource } from './split';
import { analyze, fromForm, type Form } from './forms';
import { template, type TemplateKind } from './templates';

export type NewSlide = string | Form | TemplateKind;

const TEMPLATE_NAMES = new Set(['title', 'bullets', 'numbered', 'code', 'image', 'table', 'twoColumns', 'background', 'exercise']);

/** A bare string is Markdown unless it is exactly a template name. */
function resolve(s: NewSlide): string {
	if (typeof s === 'string' && TEMPLATE_NAMES.has(s)) return fromForm(template(s as TemplateKind));
	return typeof s === 'string' ? s : fromForm(s);
}

const MID_TRAIL = '\n\n';
const LAST_TRAIL = '\n';

/** Keeps the blank line before a separator and the single trailing newline at the end of the file. */
function fixEdges(parts: DeckParts, wasLast: SlideSource | undefined): DeckParts {
	const last = parts.slides.length - 1;
	const slides = parts.slides.map((s, i) => {
		const newlines = (s.trail.match(/\n/g) ?? []).length;
		if (i < last && s === wasLast && newlines < 2) return { ...s, trail: MID_TRAIL };
		if (i === last && s !== wasLast && newlines > 1) return { ...s, trail: LAST_TRAIL };
		return s;
	});
	return { ...parts, slides };
}

/** Replaces the Markdown of one slide. */
export function setSlide(parts: DeckParts, index: number, md: string): DeckParts {
	const slides = parts.slides.slice();
	slides[index] = { ...slides[index]!, md };
	return { ...parts, slides };
}

/** Inserts a slide so that it ends up at `index` (0 = first, `slides.length` = last). */
export function insertSlide(parts: DeckParts, index: number, slide: NewSlide): DeckParts {
	const at = Math.max(0, Math.min(index, parts.slides.length));
	const neighbour = parts.slides[Math.min(at, parts.slides.length - 1)];
	const wasLast = parts.slides[parts.slides.length - 1];
	const fresh: SlideSource = {
		lead: neighbour && neighbour.md !== '' ? neighbour.lead || '\n' : '\n',
		md: resolve(slide),
		trail: MID_TRAIL
	};
	const slides = parts.slides.slice();
	slides.splice(at, 0, fresh);
	// n slides have n-1 separators: the new slide brings one (it sits before the one that followed it,
	// or after the previous last slide).
	const seps = parts.seps.slice();
	seps.splice(at === slides.length - 1 ? at - 1 : at, 0, separatorOf(parts));
	const out = fixEdges({ ...parts, slides, seps }, wasLast);
	// The new slide is last: it takes the file-ending trail.
	if (at === slides.length - 1) {
		const s = out.slides.slice();
		s[at] = { ...s[at]!, trail: wasLast?.trail ?? LAST_TRAIL };
		return { ...out, slides: s };
	}
	return out;
}

function separatorOf(parts: DeckParts): string {
	const s = parts.seps.find((x) => x.endsWith('\n'));
	return s ?? DEFAULT_SEPARATOR;
}

export function deleteSlide(parts: DeckParts, index: number): DeckParts {
	if (parts.slides.length <= 1 || index < 0 || index >= parts.slides.length) return parts;
	const wasLast = parts.slides[parts.slides.length - 1];
	const slides = parts.slides.slice();
	const [removed] = slides.splice(index, 1);
	const seps = parts.seps.slice();
	seps.splice(index === parts.slides.length - 1 ? index - 1 : index, 1);
	const out = fixEdges({ ...parts, slides, seps }, wasLast);
	if (removed === wasLast) {
		const s = out.slides.slice();
		const k = s.length - 1;
		s[k] = { ...s[k]!, trail: wasLast!.trail };
		return { ...out, slides: s };
	}
	return out;
}

export function duplicateSlide(parts: DeckParts, index: number): DeckParts {
	const src = parts.slides[index];
	if (!src) return parts;
	return insertSlide(parts, index + 1, src.md);
}

/**
 * Replaces an exercise slide holding k > 1 exercises by k slides with one each. Every new slide
 * repeats the heading and the slide-local directives; the intro and the speaker notes stay with the
 * first. Anything that is not such a slide is returned unchanged.
 */
export function splitExerciseSlide(parts: DeckParts, index: number): DeckParts {
	const src = parts.slides[index];
	if (!src) return parts;
	const { form } = analyze(src.md);
	if (form.type !== 'exercise' || form.exercises.length < 2) return parts;
	const mds = form.exercises.map((entry, k) =>
		fromForm({ ...form, intro: k === 0 ? form.intro : '', notes: k === 0 ? form.notes : [], exercises: [entry] })
	);
	let out = setSlide(parts, index, mds[0]!);
	for (let k = 1; k < mds.length; k++) out = insertSlide(out, index + k, mds[k]!);
	return out;
}

/** Moves the slide at `from` so that it ends up at `to`. */
export function moveSlide(parts: DeckParts, from: number, to: number): DeckParts {
	const n = parts.slides.length;
	if (from === to || from < 0 || from >= n || to < 0 || to >= n) return parts;
	const wasLast = parts.slides[n - 1];
	const slides = parts.slides.slice();
	const [moved] = slides.splice(from, 1);
	slides.splice(to, 0, moved!);
	const out = fixEdges({ ...parts, slides }, wasLast);
	// The slide that is last now takes over the file-ending trail.
	const k = slides.length - 1;
	if (slides[k] !== wasLast) {
		const s = out.slides.slice();
		s[k] = { ...s[k]!, trail: wasLast!.trail };
		return { ...out, slides: s };
	}
	return out;
}

/** Convenience: apply a markdown → markdown transform on the whole deck text. */
export function mapDeck(markdown: string, fn: (parts: DeckParts) => DeckParts): string {
	return joinDeck(fn(splitDeck(markdown)));
}
