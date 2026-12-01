import { describe, expect, it } from 'vitest';
import { deckStyleElement, scopeDeckCss } from './deckStyle.js';

describe('deckStyleElement', () => {
	it('wraps the css', () => {
		expect(deckStyleElement('a{b:c}')).toBe('<style id="deck-css">a{b:c}</style>');
	});

	it('leaves no end tag inside, however </style is spelled or recombined', () => {
		for (const css of ['a{content:"</style><script>alert(1)</script>"}', 'a{content:"</st</style yle"}', '</STYLE >', '<<//style/style>', '</</style/style>']) {
			const inner = deckStyleElement(css).slice('<style id="deck-css">'.length, -'</style>'.length);
			expect(inner, css).not.toMatch(/<\/style/i);
			// Stripping what is left changes nothing: there is nothing to recombine.
			expect(inner.replace(/<\/style/gi, '')).toBe(inner);
		}
	});

	it('keeps a css string that contained </ readable to CSS', () => {
		expect(deckStyleElement('a{content:"</b>"}')).toContain('content:"<\\/b>"');
	});
});

describe('deckStyleElement id', () => {
	it('takes another id so several decks do not share one', () => {
		expect(deckStyleElement('a{b:c}', 'deck-css-2')).toBe('<style id="deck-css-2">a{b:c}</style>');
	});
});

describe('scopeDeckCss', () => {
	it('adds the deck class to every div.marpit prefix, without specificity', () => {
		expect(scopeDeckCss('div.marpit > svg > foreignObject > section h1{a:b}\ndiv.marpit>svg{c:d}', 3)).toBe(
			'div.marpit:where(.deck-3) > svg > foreignObject > section h1{a:b}\ndiv.marpit:where(.deck-3)>svg{c:d}'
		);
	});
	it('scopes each selector of a list and the end of the input', () => {
		expect(scopeDeckCss('div.marpit,div.marpit section{a:b}div.marpit', 0)).toBe(
			'div.marpit:where(.deck-0),div.marpit:where(.deck-0) section{a:b}div.marpit:where(.deck-0)'
		);
	});
	it('leaves div.marpit-foo and div.marpitx alone', () => {
		const css = 'div.marpit-foo{a:b}div.marpitx{c:d}div.marpit_y{e:f}';
		expect(scopeDeckCss(css, 1)).toBe(css);
	});
	it('keeps @import first and other css untouched', () => {
		const css = '@import url("x.css");section{a:b}';
		expect(scopeDeckCss(css, 1)).toBe(css);
	});
});
