/**
 * The `<style id="deck-css">` element (or another `id`, when several decks share one document) for `{@html}`. A deck's CSS is not trusted: it must not be able to close the element.
 * Every `</` becomes `<\/` (the same inside a CSS string, never an end tag, and a single pass cannot make a new one);
 * stripping `</style` once would let `</st</style yle` grow back into one. The backend does the same already.
 */
export function deckStyleElement(css: string, id = 'deck-css'): string {
	return `<style id="${id}">${css.replace(/<\//g, '<\\/')}</style>`;
}

/**
 * Scopes a deck's CSS to `div.marpit:where(.deck-<n>)` so decks with different themes in one document do not
 * restyle each other. `:where` adds no specificity: otherwise Marp's print rule (svg 100vw x 100vh, A4 in Firefox) would beat
 * the fixed slide size of PrintSheet. `div.marpit-foo` and `div.marpitx` are other names and stay as they are.
 */
export function scopeDeckCss(css: string, n: number): string {
	return css.replace(/div\.marpit(?![\w-])/g, `div.marpit:where(.deck-${n})`);
}
