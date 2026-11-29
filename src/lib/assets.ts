import { API } from './api.js';

/**
 * The backend renders slide HTML and deck CSS with root-relative asset URLs (`/api/decks/...`).
 * That only resolves when the app is served from the API's own origin. The student app lives on
 * another origin (GitHub Pages), so those URLs are prefixed with the absolute API base.
 * With the relative default base (`/api`) nothing changes.
 */
const isAbsolute = (apiBase: string) => /^https?:\/\//i.test(apiBase);
const trim = (apiBase: string) => apiBase.replace(/\/+$/, '');

/** Same for plain CSS text (the deck CSS endpoints): `url(/api/...)`, quoted or not. */
export function absolutizeApiCss(cssText: string, apiBase: string): string {
	if (!isAbsolute(apiBase) || !cssText.includes('/api/')) return cssText;
	const base = trim(apiBase);
	return cssText.replace(/(url\(\s*(?:&quot;|&#39;|["'])?\s*)\/api\//gi, (_m, pre: string) => `${pre}${base}/`);
}

export function absolutizeApiUrls(html: string, apiBase: string): string {
	if (!isAbsolute(apiBase) || !html.includes('/api/')) return html;
	const base = trim(apiBase);
	const fix = (u: string) => (u.startsWith('/api/') ? base + u.slice(4) : u);
	const css = (s: string) => absolutizeApiCss(s, apiBase);

	return html
		.replace(/(<style\b[^>]*>)([\s\S]*?)(<\/style>)/gi, (_m, a: string, body: string, c: string) => a + css(body) + c)
		.replace(
			/([\s:](?:src|href|poster|data-src)\s*=\s*)(?:"([^"]*)"|'([^']*)')/gi,
			(_m, pre: string, dq?: string, sq?: string) =>
				dq !== undefined ? `${pre}"${fix(dq)}"` : `${pre}'${fix(sq ?? '')}'`
		)
		.replace(/(\ssrcset\s*=\s*)(?:"([^"]*)"|'([^']*)')/gi, (_m, pre: string, dq?: string, sq?: string) => {
			const rewrite = (v: string) =>
				v
					.split(',')
					.map((cand) => cand.replace(/^(\s*)(\S+)/, (_x, ws: string, url: string) => ws + fix(url)))
					.join(',');
			return dq !== undefined ? `${pre}"${rewrite(dq)}"` : `${pre}'${rewrite(sq ?? '')}'`;
		})
		.replace(/(\sstyle\s*=\s*)(?:"([^"]*)"|'([^']*)')/gi, (_m, pre: string, dq?: string, sq?: string) =>
			dq !== undefined ? `${pre}"${css(dq)}"` : `${pre}'${css(sq ?? '')}'`
		);
}

/** Slide HTML or deck CSS from the API, made loadable from this app's origin. */
export function withApiOrigin(s: string): string {
	return absolutizeApiUrls(s, API);
}

export function withApiOriginCss(css: string): string {
	return absolutizeApiCss(css, API);
}
