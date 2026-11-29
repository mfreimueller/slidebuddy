// Toolbar actions for single-line fields: they insert Markdown around the selection.

export type InlineKind = 'bold' | 'italic' | 'code' | 'link';

export interface InlineEdit {
	value: string;
	/** Selection to restore (start, end). */
	start: number;
	end: number;
}

const WRAP: Record<'bold' | 'italic' | 'code', string> = { bold: '**', italic: '*', code: '`' };

export function applyInline(value: string, start: number, end: number, kind: InlineKind): InlineEdit {
	const sel = value.slice(start, end);
	if (kind === 'link') {
		const label = sel || 'Link';
		const url = 'https://';
		const text = `[${label}](${url})`;
		const urlStart = start + label.length + 3;
		return { value: value.slice(0, start) + text + value.slice(end), start: urlStart, end: urlStart + url.length };
	}
	const m = WRAP[kind];
	const before = value.slice(Math.max(0, start - m.length), start);
	const after = value.slice(end, end + m.length);
	if (sel && before === m && after === m) {
		// Already wrapped: toggle off.
		return {
			value: value.slice(0, start - m.length) + sel + value.slice(end + m.length),
			start: start - m.length,
			end: end - m.length
		};
	}
	return {
		value: value.slice(0, start) + m + sel + m + value.slice(end),
		start: start + m.length,
		end: end + m.length
	};
}
