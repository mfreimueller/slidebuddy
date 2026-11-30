import { describe, expect, it } from 'vitest';
import { deckStyleElement } from './deckStyle.js';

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
