# SlideBuddy student app

The student app of SlideBuddy: students join a live presentation with a code, follow the unlocked slides, solve
exercises, and review slides afterwards or through their course. It is a static single-page app
(SvelteKit + Svelte 5) for GitHub Pages.

The SlideBuddy server and the teacher app are **not** public; this app needs a running SlideBuddy backend.

The German teacher manual lives in [`manual/`](manual/) (VitePress). The Pages workflow publishes it next to the app,
under `<base path>/handbuch/`.

## Licence

[PolyForm Noncommercial License 1.0.0](LICENSE). Noncommercial use, including use by schools and teachers, is
allowed. Commercial use requires permission: contact the repository owner via their GitHub profile.

## Run locally

```bash
npm ci
VITE_API_URL=https://your-backend.example.org/api npm run dev   # http://localhost:5173
```

Without `VITE_API_URL` the app calls `/api` on its own origin; `npm run dev` proxies that to
`http://localhost:3000`. The backend must allow your origin in its `ALLOWED_ORIGINS`.

## Checks and build

```bash
npm run check
npm test
VITE_API_URL=https://your-backend.example.org/api BASE_PATH=/your-repo-name npm run build   # output in build/
```

`BASE_PATH` is the URL path the site is served under (empty at a domain root). Pages deployment:
`.github/workflows/pages.yml` (repository variable `VITE_API_URL`, optional `PAGES_BASE_PATH`).

## Contributing

Issues are welcome. Development happens in a private upstream repository and this repository is a mirror: new
upstream commits are pushed here, so pull requests may be re-applied upstream by hand (you stay
credited as author where possible) rather than merged here.
