import process from 'node:process';
import adapter from '@sveltejs/adapter-static';
import { sveltekit } from '@sveltejs/kit/vite';
import { defineConfig, loadEnv } from 'vite';

// GitHub Pages serves this app under /slidebuddy, so builds get BASE_PATH=/slidebuddy.
const base = (process.argv.includes('dev') ? '' : (process.env.BASE_PATH ?? '')) as '' | `/${string}`;

// Content-Security-Policy (docs/spec-security-hardening.md §6), written into a <meta> tag of every page (hash mode: the
// inline script SvelteKit generates gets its hash). The API origin is whatever VITE_API_URL says at build time; the
// default `/api` is the app's own origin. Style attributes and <style> elements need 'unsafe-inline': slides arrive
// as HTML with inline styles, and the deck CSS is a <style> the app adds. Theme CSS imports Google Fonts (Spengergasse) or Bunny Fonts (Marp's own themes).
// `frame-ancestors` cannot be set by <meta>; docs/deployment.md has the header.
type Csp = NonNullable<NonNullable<Parameters<typeof sveltekit>[0]>['csp']>;

function csp(apiUrl: string | undefined, dev: boolean): Csp {
	const api = apiUrl && /^https?:\/\//i.test(apiUrl) ? [new URL(apiUrl).origin] : [];
	// Kit's directive types only take hosts of a certain shape, so this is typed loosely.
	const directives: Record<string, string[]> = {
		'default-src': ['self'],
		'script-src': ['self'],
		'style-src': ['self', 'unsafe-inline', 'https://fonts.googleapis.com', 'https://fonts.bunny.net'],
		'font-src': ['self', 'data:', 'https://fonts.gstatic.com', 'https://fonts.bunny.net'],
		'img-src': ['self', 'data:', 'blob:', 'https:', ...api],
		'media-src': ['self', 'blob:', 'https:', ...api],
		'connect-src': ['self', ...api, ...(dev ? ['ws://localhost:*', 'http://localhost:*'] : [])],
		'object-src': ['none'],
		'base-uri': ['none'],
		'form-action': ['self'],
		'frame-src': ['none']
	};
	return { mode: 'hash', directives: directives as Csp['directives'] };
}

export default defineConfig(({ command, mode }) => ({
	plugins: [
		sveltekit({
			compilerOptions: {
				// Force runes mode for the project, except for libraries. Can be removed in svelte 6.
				runes: ({ filename }) =>
					filename.split(/[/\\]/).includes('node_modules') ? undefined : true
			},
			// Pages answers unknown paths with 404.html, which is how deep links reach the app.
			adapter: adapter({ fallback: '404.html' }),
			paths: { base },
			csp: csp(loadEnv(mode, process.cwd(), 'VITE_').VITE_API_URL, command === 'serve')
		})
	],
	server: {
		port: 5173,
		proxy: { '/api': 'http://localhost:3000' }
	}
}));
