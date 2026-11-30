/**
 * The `<style id="deck-css">` element for `{@html}`. A deck's CSS is not trusted: it must not be able to close the element.
 * Every `</` becomes `<\/` (the same inside a CSS string, never an end tag, and a single pass cannot make a new one);
 * stripping `</style` once would let `</st</style yle` grow back into one. The backend does the same already.
 */
export function deckStyleElement(css: string): string {
	return `<style id="deck-css">${css.replace(/<\//g, '<\\/')}</style>`;
}
