import { describe, expect, it } from 'vitest';
import { absolutizeApiCss, absolutizeApiUrls as f } from './assets.js';

const B = 'https://slidebuddy.example.org/api';

describe('absolutizeApiUrls', () => {
	it('rewrites src and href', () => {
		expect(f('<img src="/api/decks/x/assets/meme.jpg">', B)).toBe(
			'<img src="https://slidebuddy.example.org/api/decks/x/assets/meme.jpg">'
		);
		expect(f("<a href='/api/decks/x/assets/a.pdf'>", B)).toContain("href='https://slidebuddy.example.org/api/decks/x/assets/a.pdf'");
		expect(f('<video poster="/api/p.png" data-src="/api/q.png">', B)).toBe(
			'<video poster="https://slidebuddy.example.org/api/p.png" data-src="https://slidebuddy.example.org/api/q.png">'
		);
	});
	it('handles pinned urls', () => {
		expect(f('<img src="/api/decks/x/at/abc123/assets/a.png">', B)).toBe(
			'<img src="https://slidebuddy.example.org/api/decks/x/at/abc123/assets/a.png">'
		);
	});
	it('rewrites each srcset candidate with descriptors', () => {
		expect(f('<img srcset="/api/a.png 1x, /api/b.png 2x, https://o.org/c.png 3x">', B)).toBe(
			'<img srcset="https://slidebuddy.example.org/api/a.png 1x, https://slidebuddy.example.org/api/b.png 2x, https://o.org/c.png 3x">'
		);
	});
	it('rewrites url() in style attributes, quoted and unquoted', () => {
		expect(f('<section style="background:url(/api/a.png)">', B)).toContain('url(https://slidebuddy.example.org/api/a.png)');
		expect(f(`<section style="background:url('/api/a.png')">`, B)).toContain(`url('https://slidebuddy.example.org/api/a.png')`);
		expect(f('<section style="background:url(&quot;/api/a.png&quot;)">', B)).toContain('url(&quot;https://slidebuddy.example.org/api/a.png&quot;)');
	});
	it('rewrites url() in style blocks', () => {
		expect(f('<style>.a{background:url(/api/a.png)} .b{background:url("/api/b.png")}</style>', B)).toBe(
			'<style>.a{background:url(https://slidebuddy.example.org/api/a.png)} .b{background:url("https://slidebuddy.example.org/api/b.png")}</style>'
		);
	});
	it('rewrites plain css text', () => {
		expect(absolutizeApiCss('@font-face{src:url( /api/f.woff2 )}', B)).toContain('url( https://slidebuddy.example.org/api/f.woff2 )');
	});
	it('handles a trailing slash on the base', () => {
		expect(f('<img src="/api/a.png">', B + '/')).toBe('<img src="https://slidebuddy.example.org/api/a.png">');
	});
	it('is a no-op for a relative base', () => {
		const h = '<img src="/api/a.png"><style>a{background:url(/api/b.png)}</style>';
		expect(f(h, '/api')).toBe(h);
		expect(f(h, '/api/')).toBe(h);
	});
	it('leaves other urls untouched', () => {
		const h = '<img src="https://x.org/api/a.png"><img src="a.png"><img src="/other/api/a.png"><a href="#x"><img src="//cdn/api/a.png"><p>see /api/foo</p><section style="background:url(data:image/png;base64,AA)">';
		expect(f(h, B)).toBe(h);
	});
});
