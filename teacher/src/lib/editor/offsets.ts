import type { DeckParts } from './split';

/** Character offset (in the LF text) where each slide's Markdown starts. */
export function slideOffsets(parts: DeckParts): number[] {
	const out: number[] = [];
	let pos = parts.frontMatter.length;
	parts.slides.forEach((s, i) => {
		out.push(pos + s.lead.length);
		pos += s.lead.length + s.md.length + s.trail.length + (parts.seps[i]?.length ?? 0);
	});
	return out;
}

/** Index of the slide that contains `pos` (positions in front matter and separators go to the nearest slide). */
export function slideAtOffset(parts: DeckParts, pos: number): number {
	const offsets = slideOffsets(parts);
	let idx = 0;
	for (let i = 0; i < offsets.length; i++) {
		if (offsets[i]! <= pos) idx = i;
		else break;
	}
	return idx;
}

/** First heading text of a slide ('' if none): the label shown in the slide rail. */
export function slideTitle(md: string): string {
	const m = /^[ \t]{0,3}#{1,6}[ \t]+(.+?)[ \t]*#*[ \t]*$/m.exec(md);
	return m ? m[1]!.replace(/[*_`]/g, '') : '';
}
