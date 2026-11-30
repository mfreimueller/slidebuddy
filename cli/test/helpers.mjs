import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import http from 'node:http';
import { execFile } from 'node:child_process';
import { fileURLToPath } from 'node:url';

export const CLI = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'slidebuddy.mjs');
export const TOKEN = 'sbp_testtoken_0123456789abcdef';

export const tmp = (prefix = 'sbtest-') => fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), prefix)));

export const PNG = Buffer.from('89504e470d0a1a0a0000000d49484452000000010000000108060000001f15c4890000000d49444154789c6360f8cfc0f01f0005000201a0f6a5c70000000049454e44ae426082', 'hex');
export const PNG2 = Buffer.concat([PNG, Buffer.from('x')]);

export const TEMPLATE = '---\nmarp: true\ntheme: spengergasse\ntitle: Demo\n---\n\n# Demo\n\n---\n\n- Erster Punkt\n';

/** An in-memory stand-in for the deck API (agent rules included). */
export async function startFakeServer(opts = {}) {
  const decks = new Map();
  const log = [];
  const state = { token: TOKEN, courses: 0, redirect: false, ...opts };
  const addDeck = (slug, markdown = TEMPLATE, extra = {}) => {
    const d = { slug, title: slug, folder: '', markdown, revision: 1, assets: new Map(), updatedBy: 'Teacher', updatedVia: 'teacher', ...extra };
    decks.set(slug, d);
    return d;
  };
  const slides = (md) => md.split('\n---\n').length;
  const summary = (d) => ({
    slug: d.slug, path: d.slug, folder: d.folder, title: d.title, slideCount: slides(d.markdown), exerciseSlideCount: 0, version: 'v', revision: d.revision,
    updatedAt: '2026-11-30T10:00:00.000Z', updatedBy: d.updatedBy, updatedVia: d.updatedVia, source: 'app', courses: state.courses,
    ...(d.markdown.includes('BROKEN') ? { error: 'Slide 2: Bad' } : {}), // a string, as in DeckSummary
  });
  const server = http.createServer(async (req, res) => {
    const chunks = [];
    for await (const c of req) chunks.push(c);
    const body = Buffer.concat(chunks);
    const url = new URL(req.url, 'http://x');
    const auth = req.headers.authorization;
    log.push({ method: req.method, path: url.pathname, auth, headers: req.headers });
    const send = (status, data, headers = {}) => {
      if (data instanceof Buffer) res.writeHead(status, headers).end(data);
      else res.writeHead(status, { 'content-type': 'application/json', ...headers }).end(data === undefined ? '' : JSON.stringify(data));
    };
    if (state.redirect && url.pathname.startsWith('/api/teacher')) return send(302, undefined, { location: `${state.redirect}${url.pathname}` });
    const pa = url.pathname.match(/^\/api\/decks\/([^/]+)\/assets\/(.+)$/);
    if (pa && req.method === 'GET') {
      const a = decks.get(pa[1])?.assets.get(decodeURIComponent(pa[2]));
      return a ? send(200, a, { 'content-type': 'image/png' }) : send(404, { error: 'NOT_FOUND', message: 'no' });
    }
    if (!url.pathname.startsWith('/api/teacher/decks')) return send(404, { error: 'NOT_FOUND', message: 'no' });
    if (auth !== `Bearer ${state.token}`) return send(401, { error: 'UNAUTHORIZED', message: 'Sign in.' });
    const rest = url.pathname.slice('/api/teacher/decks'.length);
    if (rest === '' && req.method === 'GET') return send(200, { decks: [...decks.values()].map(summary), syncedAt: 'now' });
    if (rest === '' && req.method === 'POST') {
      const b = JSON.parse(body.toString());
      const d = addDeck(String(b.title).toLowerCase().replace(/[^a-z0-9]+/g, '-'), TEMPLATE.replace('Demo', b.title), { title: b.title, folder: b.folder ?? '' });
      return send(201, summary(d));
    }
    const m = rest.match(/^\/([a-z0-9-]+)\/(source|render|assets)$/);
    if (!m) return send(403, { error: 'AGENT_FORBIDDEN', message: 'Agents may not use this route.' });
    const d = decks.get(m[1]);
    if (!d) return send(404, { error: 'DECK_NOT_FOUND', message: 'No such deck.' });
    if (m[2] === 'source' && req.method === 'GET') {
      return send(200, { slug: d.slug, folder: d.folder, title: d.title, markdown: d.markdown, revision: d.revision, assets: [...[...d.assets].map(([p]) => p), ...(state.fakeAssets ?? [])].map((p) => ({ path: p, contentType: 'image/png', size: 1 })), updatedAt: 'x', updatedBy: d.updatedBy, updatedVia: d.updatedVia });
    }
    if (m[2] === 'render' && req.method === 'POST') {
      const b = JSON.parse(body.toString());
      const errors = b.markdown.includes('BROKEN') && !state.lenientRender ? [{ slide: 2, message: 'Broken slide' }, { slide: null, message: 'Bad theme\u001b[31m' }] : [];
      if (b.slide > slides(b.markdown)) return send(400, { error: 'VALIDATION', message: `slide: the deck has no slide ${b.slide}.` });
      const html = `<section><h1>Hi</h1><img src="/api/decks/${d.slug}/assets/images/a.png"><img src="/api/decks/${d.slug}/assets/..%2F..%2Fetc%2Fpasswd.png"><img src="https://evil.example/x.png"><script>alert(1)</script><meta http-equiv="refresh" content="0;url=https://evil.example"></section>`;
      return send(200, { html, css: `section{background:url(/api/decks/${d.slug}/assets/images/a.png)} @import url(https://evil.example/x.css);`, kind: 'slide', exercises: [], errors });
    }
    if (m[2] === 'assets' && req.method === 'POST') {
      const form = await new Request('http://x/', { method: 'POST', headers: { 'content-type': req.headers['content-type'] }, body }).formData();
      const file = form.get('file');
      const want = String(form.get('path'));
      let p = want;
      for (let n = 2; d.assets.has(p) || state.alwaysSuffix; n++) {
        p = want.replace(/(\.[a-z]+)$/, `-${n}$1`);
        if (!d.assets.has(p)) break;
      }
      d.assets.set(p, Buffer.from(await file.arrayBuffer()));
      return send(201, { path: p, contentType: 'image/png', size: file.size });
    }
    if (m[2] === 'source' && req.method === 'PUT') {
      const b = JSON.parse(body.toString());
      if (state.failPut) { state.failPut = false; return send(500, { error: 'INTERNAL', message: 'boom' }); }
      if (state.raceOnPut) { state.raceOnPut = false; d.revision++; d.updatedBy = 'Someone'; }
      if (b.revision !== d.revision) return send(409, { error: 'REVISION_CONFLICT', message: 'conflict', revision: d.revision, updatedBy: d.updatedBy, updatedAt: 'x', updatedVia: d.updatedVia });
      if (b.markdown.includes('BROKEN')) return send(422, { error: 'DECK_INVALID', message: 'invalid', problem: { message: 'Broken slide', slide: 2 } });
      if (b.markdown !== d.markdown) {
        d.markdown = b.markdown;
        d.revision++;
        d.updatedVia = 'agent';
      }
      return send(200, { revision: d.revision, title: d.title, slideCount: slides(d.markdown), exerciseSlideCount: 0 });
    }
    return send(405, { error: 'X', message: 'no' });
  });
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  const url = `http://127.0.0.1:${server.address().port}`;
  return { url, decks, log, state, addDeck, close: () => new Promise((r) => { server.closeAllConnections(); server.close(r); }) };
}

/** Runs the CLI as a child process with an isolated HOME. Never touches the real config. */
export function runCli(args, { env = {}, cwd, input } = {}) {
  const home = env.HOME ?? tmp('sbhome-');
  const base = { PATH: process.env.PATH, HOME: home, XDG_CONFIG_HOME: path.join(home, '.config'), NODE_NO_WARNINGS: '1' };
  return new Promise((resolve) => {
    const child = execFile(process.execPath, [CLI, ...args], { cwd, env: { ...base, ...env }, encoding: 'utf8' }, (error, stdout, stderr) => {
      resolve({ code: error ? (typeof error.code === 'number' ? error.code : 1) : 0, stdout, stderr, all: stdout + stderr, home });
    });
    child.stdin.end(input ?? '');
  });
}

export const authEnv = (srv) => ({ SLIDEBUDDY_URL: srv.url, SLIDEBUDDY_TOKEN: TOKEN });

/** A fake Chrome: records its arguments and writes a PNG where --screenshot= says. */
export function fakeChrome(dir) {
  const file = path.join(dir, 'chrome.sh');
  fs.writeFileSync(file, `#!/bin/sh\necho "$@" >> "${dir}/chrome-args.txt"\nfor a in "$@"; do case "$a" in --screenshot=*) printf 'PNGDATA' > "\${a#--screenshot=}";; esac; done\n`, { mode: 0o755 });
  return { path: file, args: () => fs.readFileSync(path.join(dir, 'chrome-args.txt'), 'utf8') };
}
