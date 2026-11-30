import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { startFakeServer, runCli, authEnv, tmp, fakeChrome, TOKEN, TEMPLATE, PNG, PNG2 } from './helpers.mjs';

async function setup(t, opts) {
  const srv = await startFakeServer(opts);
  t.after(() => srv.close());
  const env = authEnv(srv);
  const root = tmp();
  const run = (args, o = {}) => runCli(args, { env: { ...env, ...o.env }, cwd: o.cwd ?? root, input: o.input });
  const deck = srv.addDeck('demo');
  const pulled = async () => {
    const r = await run(['pull', 'demo']);
    assert.equal(r.code, 0, r.all);
    return path.join(root, 'demo');
  };
  const reqs = (pred) => srv.log.filter(pred);
  const writes = () => srv.log.filter((l) => l.method === 'PUT' || (l.method === 'POST' && l.path.endsWith('/assets')));
  return { srv, env, root, run, deck, pulled, reqs, writes };
}
const read = (...p) => fs.readFileSync(path.join(...p), 'utf8');
const state = (dir) => JSON.parse(read(dir, '.slidebuddy', 'state.json'));
const noToken = (r) => assert.ok(!r.all.includes(TOKEN) && !r.all.includes('testtoken'), 'token must not appear in output');

// ---------- help, usage, login, configuration ----------

test('help lists every command; unknown commands and options exit 1', async () => {
  const h = await runCli(['help']);
  assert.equal(h.code, 0);
  for (const c of ['login', 'list', 'new', 'pull', 'pull --merge', 'status', 'diff', 'check', 'preview', 'push', '--dry-run', '--allow-shift', '--json']) assert.ok(h.stdout.includes(c), c);
  assert.equal((await runCli([])).code, 0);
  assert.equal((await runCli(['nope'])).code, 1);
  assert.equal((await runCli(['list', '--bogus'])).code, 1);
});

test('login: token from stdin, config 0600 in a 0700 directory, nothing printed, verified with GET', async (t) => {
  const s = await setup(t);
  const home = tmp();
  const r = await runCli(['login', s.srv.url], { env: { HOME: home }, input: `${TOKEN}\n` });
  assert.equal(r.code, 0, r.all);
  noToken(r);
  const cfg = path.join(home, '.config', 'slidebuddy', 'config.json');
  assert.equal(fs.statSync(cfg).mode & 0o777, 0o600);
  assert.equal(fs.statSync(path.dirname(cfg)).mode & 0o777, 0o700);
  assert.deepEqual(JSON.parse(fs.readFileSync(cfg, 'utf8')), { url: s.srv.url, token: TOKEN });
  assert.equal(s.srv.log[0].path, '/api/teacher/decks'); // no trailing slash
  assert.equal(s.srv.log[0].auth, `Bearer ${TOKEN}`);
  // the stored login works without environment variables
  const l = await runCli(['list', '--json'], { env: { HOME: home } });
  assert.equal(l.code, 0, l.all);
});

test('login: existing config with loose mode is tightened; a wrong token writes nothing; a token argument is refused', async (t) => {
  const s = await setup(t);
  const home = tmp();
  const dir = path.join(home, '.config', 'slidebuddy');
  fs.mkdirSync(dir, { recursive: true, mode: 0o755 });
  fs.writeFileSync(path.join(dir, 'config.json'), '{"url":"x"}', { mode: 0o644 });
  const bad = await runCli(['login', s.srv.url], { env: { HOME: home }, input: 'sbp_wrongwrongwrong\n' });
  assert.equal(bad.code, 1);
  assert.equal(read(dir, 'config.json'), '{"url":"x"}');
  const ok = await runCli(['login', s.srv.url], { env: { HOME: home }, input: `${TOKEN}\n` });
  assert.equal(ok.code, 0);
  assert.equal(fs.statSync(path.join(dir, 'config.json')).mode & 0o777, 0o600);
  const arg = await runCli(['login', s.srv.url, TOKEN], { env: { HOME: home } });
  assert.equal(arg.code, 1);
  noToken(arg);
});

test('https rule: plain http is refused except for localhost, nothing is sent', async () => {
  const r = await runCli(['login', 'http://example.org'], { input: `${TOKEN}\n` });
  assert.equal(r.code, 1);
  assert.match(r.stderr, /https/);
  noToken(r);
  const e = await runCli(['list'], { env: { SLIDEBUDDY_URL: 'http://example.org', SLIDEBUDDY_TOKEN: TOKEN } });
  assert.equal(e.code, 1);
  noToken(e);
});

test('redirects are not followed and the token is not forwarded', async (t) => {
  const target = await startFakeServer();
  t.after(() => target.close());
  const s = await setup(t, { redirect: target.url });
  const r = await s.run(['list']);
  assert.equal(r.code, 1);
  assert.match(r.stderr, /redirect/);
  noToken(r);
  assert.equal(target.log.length, 0);
});

test('a stored token is only sent to the stored URL', async (t) => {
  const s = await setup(t);
  const other = await startFakeServer();
  t.after(() => other.close());
  const home = tmp();
  assert.equal((await runCli(['login', s.srv.url], { env: { HOME: home }, input: `${TOKEN}\n` })).code, 0);
  const before = s.srv.log.length;
  const r = await runCli(['list'], { env: { HOME: home, SLIDEBUDDY_URL: other.url } });
  assert.equal(r.code, 1);
  assert.match(r.stderr, /only sent to its own server/);
  noToken(r);
  assert.equal(other.log.length, 0);
  assert.equal(s.srv.log.length, before);
});

test('not logged in: a clear error and exit 1', async () => {
  const r = await runCli(['list']);
  assert.equal(r.code, 1);
  assert.match(r.stderr, /Not logged in/);
});

test('server errors never echo the token and control characters are removed', async (t) => {
  const s = await setup(t);
  const dir = await s.pulled();
  fs.writeFileSync(path.join(dir, 'deck.md'), TEMPLATE + '\nBROKEN\n');
  const r = await s.run(['check'], { cwd: dir });
  assert.equal(r.code, 1);
  assert.ok(!r.all.includes('\u001b'));
  noToken(r);
  const bad = await s.run(['list'], { env: { SLIDEBUDDY_TOKEN: 'sbp_wrongwrongwrong' } });
  assert.equal(bad.code, 1);
  assert.ok(!bad.all.includes('sbp_wrongwrongwrong'));
});

// ---------- list / new ----------

test('list: table and --json, always without a trailing slash', async (t) => {
  const s = await setup(t);
  s.srv.addDeck('broken', TEMPLATE + 'BROKEN\n', { title: 'Kaputt', folder: 'unit1' });
  const r = await s.run(['list']);
  assert.equal(r.code, 0, r.all);
  for (const w of ['SLUG', 'FOLDER', 'TITLE', 'SLIDES', 'COURSES', 'LAST EDIT', 'ERROR', 'demo', 'unit1', 'Kaputt', 'Slide 2: Bad']) assert.ok(r.stdout.includes(w), w);
  const j = JSON.parse((await s.run(['list', '--json'])).stdout);
  assert.deepEqual(j.map((d) => d.slug), ['demo', 'broken']);
  assert.ok(s.reqs(() => true).every((l) => l.path === '/api/teacher/decks'));
});

test('new: creates the deck, then pulls it into ./<slug>', async (t) => {
  const s = await setup(t);
  const r = await s.run(['new', '--title', 'Mein Deck', '--folder', 'f']);
  assert.equal(r.code, 0, r.all);
  const dir = path.join(s.root, 'mein-deck');
  assert.match(read(dir, 'deck.md'), /Mein Deck/);
  assert.equal(state(dir).slug, 'mein-deck');
  assert.equal(s.srv.decks.get('mein-deck').folder, 'f');
  assert.equal((await s.run(['new'])).code, 1);
});

// ---------- pull ----------

test('pull: writes deck.md, base.md, state.json and images; the token is not sent for images', async (t) => {
  const s = await setup(t);
  s.deck.assets.set('images/a.png', PNG);
  s.deck.markdown = TEMPLATE + '\n![](images/a.png)\n';
  const dir = await s.pulled();
  assert.equal(read(dir, 'deck.md'), s.deck.markdown);
  assert.equal(read(dir, '.slidebuddy', 'base.md'), s.deck.markdown);
  assert.deepEqual(fs.readFileSync(path.join(dir, 'images', 'a.png')), PNG);
  const st = state(dir);
  assert.equal(st.url, s.srv.url);
  assert.equal(st.revision, 1);
  assert.equal(Object.keys(st.assets)[0], 'images/a.png');
  assert.ok(!JSON.stringify(st).includes(TOKEN));
  const img = s.reqs((l) => l.path.startsWith('/api/decks/'));
  assert.equal(img.length, 1);
  assert.equal(img[0].auth, undefined);
});

test('pull: custom directory, refuses a foreign non-empty directory and local changes', async (t) => {
  const s = await setup(t);
  const target = path.join(s.root, 'elsewhere');
  assert.equal((await s.run(['pull', 'demo', target])).code, 0);
  assert.ok(fs.existsSync(path.join(target, 'deck.md')));
  fs.mkdirSync(path.join(s.root, 'full'));
  fs.writeFileSync(path.join(s.root, 'full', 'x.txt'), 'x');
  const full = await s.run(['pull', 'demo', path.join(s.root, 'full')]);
  assert.equal(full.code, 1);
  fs.appendFileSync(path.join(target, 'deck.md'), 'local edit\n');
  const again = await s.run(['pull', 'demo', target]);
  assert.equal(again.code, 1);
  assert.match(again.stderr, /pull --merge/);
  assert.match(read(target, 'deck.md'), /local edit/);
  // without local changes a second pull updates
  fs.writeFileSync(path.join(target, 'deck.md'), read(target, '.slidebuddy', 'base.md'));
  s.deck.markdown += '\nserver edit\n';
  s.deck.revision = 2;
  assert.equal((await s.run(['pull', 'demo', target])).code, 0);
  assert.match(read(target, 'deck.md'), /server edit/);
  assert.equal(state(target).revision, 2);
});

test('pull: bad slugs are refused before any request', async (t) => {
  const s = await setup(t);
  for (const slug of ['../x', 'A', '.', 'a/b', '-h']) {
    const r = await s.run(['pull', slug]);
    assert.equal(r.code, 1, slug);
  }
  assert.equal(s.srv.log.length, 0);
});

test('pull: image paths from the server that escape or enter .slidebuddy are refused, nothing is written', async (t) => {
  for (const bad of ['../evil.png', 'images/../../evil.png', '/etc/evil.png', 'a\\b.png', '.slidebuddy/x.png', '.slidebuddy/state.json', 'images/x.exe', 'deck.md']) {
    const s = await setup(t, { fakeAssets: [bad] });
    const r = await s.run(['pull', 'demo']);
    assert.equal(r.code, 1, bad);
    assert.ok(!fs.existsSync(path.join(s.root, 'demo')), bad);
    assert.ok(!fs.existsSync(path.join(s.root, 'evil.png')));
  }
});

test('pull --merge refuses to write an image through a symlink that leaves the directory', async (t) => {
  const s = await setup(t);
  const dir = await s.pulled();
  const outside = tmp();
  fs.symlinkSync(outside, path.join(dir, 'images'));
  s.deck.assets.set('images/new.png', PNG);
  s.deck.revision = 2;
  const r = await s.run(['pull', '--merge'], { cwd: dir });
  assert.equal(r.code, 1, r.all);
  assert.deepEqual(fs.readdirSync(outside), []);
  assert.equal(state(dir).revision, 1);
});

test('pull never overwrites a different local file with a server image', async (t) => {
  const s = await setup(t);
  const dir = await s.pulled();
  fs.mkdirSync(path.join(dir, 'images'));
  fs.writeFileSync(path.join(dir, 'images', 'x.png'), PNG2);
  s.deck.assets.set('images/x.png', PNG);
  s.deck.revision = 2;
  const r = await s.run(['pull', '--merge'], { cwd: dir });
  assert.equal(r.code, 1);
  assert.deepEqual(fs.readFileSync(path.join(dir, 'images', 'x.png')), PNG2);
});

// ---------- status / diff / check ----------

test('status and diff report local changes, new images and a server that moved on', async (t) => {
  const s = await setup(t);
  const dir = await s.pulled();
  assert.match((await s.run(['status'], { cwd: dir })).stdout, /deck\.md: unchanged[\s\S]*server: unchanged/);
  assert.equal((await s.run(['diff'], { cwd: dir })).stdout.trim(), 'No changes.');
  fs.appendFileSync(path.join(dir, 'deck.md'), '\n![](images/n.png)\n');
  fs.mkdirSync(path.join(dir, 'images'));
  fs.writeFileSync(path.join(dir, 'images', 'n.png'), PNG);
  fs.writeFileSync(path.join(dir, 'images', 'stray.png'), PNG);
  s.deck.revision = 5;
  s.deck.updatedVia = 'agent';
  const st = await s.run(['status'], { cwd: dir });
  assert.match(st.stdout, /deck\.md: modified/);
  assert.match(st.stdout, /1 new \(images\/n\.png\)/);
  assert.match(st.stdout, /not referenced.*images\/stray\.png/);
  assert.match(st.stdout, /moved on to revision 5/);
  const d = await s.run(['diff'], { cwd: dir });
  assert.match(d.stdout, /^--- base\.md/m);
  assert.match(d.stdout, /^\+!\[\]\(images\/n\.png\)/m);
  // Escape sequences in a deck never reach the terminal.
  fs.appendFileSync(path.join(dir, 'deck.md'), '\nred \u001b[31m\ttab \u009b1m\n');
  const e = await s.run(['diff'], { cwd: dir });
  assert.match(e.stdout, /^\+red \[31m\ttab 1m$/m);
  assert.ok(!/[\u001b\u009b]/.test(e.stdout));
});

test('status: changed image, missing image and unresolved markers', async (t) => {
  const s = await setup(t);
  s.deck.assets.set('images/a.png', PNG);
  const dir = await s.pulled();
  fs.writeFileSync(path.join(dir, 'images', 'a.png'), PNG2);
  fs.appendFileSync(path.join(dir, 'deck.md'), '\n![](images/gone.png)\n<<<<<<< slidebuddy: local\n');
  const st = await s.run(['status'], { cwd: dir });
  assert.match(st.stdout, /1 changed \(images\/a\.png/);
  assert.match(st.stdout, /problem: image images\/gone\.png: referenced but not found/);
  assert.match(st.stdout, /unresolved merge markers/);
});

test('check: valid deck exits 0; all errors and missing images are listed with exit 1', async (t) => {
  const s = await setup(t);
  const dir = await s.pulled();
  const ok = await s.run(['check'], { cwd: dir });
  assert.equal(ok.code, 0, ok.all);
  assert.match(ok.stdout, /^OK/);
  fs.writeFileSync(path.join(dir, 'deck.md'), TEMPLATE + '\nBROKEN\n![](images/missing.png)\n![x](../up.png)\n');
  const bad = await s.run(['check'], { cwd: dir });
  assert.equal(bad.code, 1);
  assert.match(bad.stdout, /slide 2: Broken slide/);
  assert.match(bad.stdout, /deck: Bad theme/);
  assert.match(bad.stdout, /images\/missing\.png: referenced but not found locally/);
  assert.match(bad.stdout, /\.\.\/up\.png: path not allowed/);
  const post = s.reqs((l) => l.path.endsWith('/render'));
  assert.ok(post.length >= 2);
});

test('commands in a folder that is not a working copy fail with exit 1', async (t) => {
  const s = await setup(t);
  for (const c of ['status', 'diff', 'check', 'push', 'preview']) assert.equal((await s.run(c === 'preview' ? [c, '--all'] : [c])).code, 1, c);
});

test('a working copy of another server is refused without sending anything', async (t) => {
  const s = await setup(t);
  const dir = await s.pulled();
  const st = state(dir);
  st.url = 'https://other.example';
  fs.writeFileSync(path.join(dir, '.slidebuddy', 'state.json'), JSON.stringify(st));
  const before = s.srv.log.length;
  for (const c of [['status'], ['push'], ['check'], ['pull', '--merge'], ['preview', '--slide', '1']]) {
    const r = await s.run(c, { cwd: dir });
    assert.equal(r.code, 1, c.join(' '));
    assert.match(r.stderr, /belongs to https:\/\/other\.example/);
  }
  assert.equal(s.srv.log.length, before);
});

// ---------- preview ----------

test('preview: renders with the server, local images, strict CSP, headless Chrome with a fresh profile and no --no-sandbox', async (t) => {
  const s = await setup(t);
  s.deck.assets.set('images/a.png', PNG);
  const dir = await s.pulled();
  const chromeDir = tmp();
  const chrome = fakeChrome(chromeDir);
  const r = await s.run(['preview', '--slide', '2'], { cwd: dir, env: { CHROME_PATH: chrome.path } });
  assert.equal(r.code, 0, r.all);
  const png = path.join(dir, '.slidebuddy', 'preview', 'slide-2.png');
  assert.ok(r.stdout.includes(png));
  assert.ok(fs.existsSync(png));
  const html = read(dir, '.slidebuddy', 'preview', 'slide-2.html');
  assert.match(html, /Content-Security-Policy" content="default-src 'none'; img-src file: data:/);
  assert.ok(html.includes(`file://${fs.realpathSync(dir)}/images/a.png`));
  assert.doesNotMatch(html, /<script|<iframe|\/api\/decks\//i);
  const args = chrome.args();
  assert.match(args, /--headless/);
  assert.match(args, /--user-data-dir=\S*slidebuddy-chrome-/);
  assert.match(args, /--window-size=1280,720/);
  assert.doesNotMatch(args, /--no-sandbox/);
  assert.match(args, /--use-mock-keychain/);
  assert.match(args, /--password-store=basic/);
  assert.match(args, /file:\/\/\S*slide-2\.html/);
  assert.ok(!fs.existsSync(args.match(/--user-data-dir=(\S+)/)[1]), 'temporary profile removed');
  const render = s.reqs((l) => l.path.endsWith('/render')).at(-1);
  assert.ok(render);
});

test('preview --all makes one PNG per slide; without Chrome the HTML is left and it says so', async (t) => {
  const s = await setup(t);
  const dir = await s.pulled();
  const chrome = fakeChrome(tmp());
  const all = await s.run(['preview', '--all'], { cwd: dir, env: { CHROME_PATH: chrome.path } });
  assert.equal(all.code, 0, all.all);
  assert.equal(all.stdout.trim().split('\n').length, 2);
  fs.rmSync(path.join(dir, '.slidebuddy', 'preview'), { recursive: true });
  const none = await s.run(['preview', '--slide', '1'], { cwd: dir, env: { CHROME_PATH: path.join(tmp(), 'nochrome') } });
  assert.equal(none.code, 1); // CHROME_PATH set but missing is an error
  const home = tmp();
  const noChrome = await runCli(['preview', '--slide', '1'], { cwd: dir, env: { ...s.env, HOME: home, PATH: process.env.PATH, CHROME_PATH: '' } });
  if (!fs.existsSync('/Applications/Google Chrome.app') && !fs.existsSync('/usr/bin/google-chrome')) {
    assert.equal(noChrome.code, 0, noChrome.all);
    assert.match(noChrome.stdout, /Chrome was not found/);
    assert.ok(fs.existsSync(path.join(dir, '.slidebuddy', 'preview', 'slide-1.html')));
  }
  assert.equal((await s.run(['preview'], { cwd: dir })).code, 1);
  assert.equal((await s.run(['preview', '--slide', '99'], { cwd: dir, env: { CHROME_PATH: chrome.path } })).code, 1);
});

// ---------- push ----------

test('push: saves, updates state and base, deck.md stays byte identical (no newline normalisation)', async (t) => {
  const s = await setup(t);
  const dir = await s.pulled();
  const edited = TEMPLATE.replace(/\n/g, '\r\n') + '\r\nNo final newline  ';
  fs.writeFileSync(path.join(dir, 'deck.md'), edited);
  const dry = await s.run(['push', '--dry-run'], { cwd: dir });
  assert.equal(dry.code, 0, dry.all);
  assert.match(dry.stdout, /No final newline/);
  assert.equal(s.writes().length, 0);
  const r = await s.run(['push'], { cwd: dir });
  assert.equal(r.code, 0, r.all);
  assert.match(r.stdout, /Pushed demo: revision 2/);
  assert.equal(s.deck.markdown, edited);
  assert.equal(read(dir, 'deck.md'), edited);
  assert.equal(read(dir, '.slidebuddy', 'base.md'), edited);
  assert.equal(state(dir).revision, 2);
  const again = await s.run(['push'], { cwd: dir });
  assert.match(again.stdout, /Nothing to push/);
  noToken(r);
});

test('push: unresolved merge markers (our labels) stop it; Git markers in a lecture deck do not', async (t) => {
  const s = await setup(t);
  const dir = await s.pulled();
  const git = '\n```\n<<<<<<< HEAD\na\n=======\nb\n>>>>>>> feature\n```\n';
  fs.appendFileSync(path.join(dir, 'deck.md'), git);
  assert.equal((await s.run(['push'], { cwd: dir })).code, 0);
  fs.appendFileSync(path.join(dir, 'deck.md'), '\n<<<<<<< slidebuddy: local\nx\n=======\ny\n>>>>>>> slidebuddy: server r3\n');
  const r = await s.run(['push'], { cwd: dir });
  assert.equal(r.code, 1);
  assert.match(r.stderr, /merge markers/);
  assert.equal(s.deck.revision, 2);
});

test('push: a deck that does not check stops before any write', async (t) => {
  const s = await setup(t);
  const dir = await s.pulled();
  fs.appendFileSync(path.join(dir, 'deck.md'), '\nBROKEN\n![](images/missing.png)\n');
  const r = await s.run(['push'], { cwd: dir });
  assert.equal(r.code, 1);
  assert.match(r.stdout, /slide 2: Broken slide/);
  assert.equal(s.writes().length, 0);
});

test('push: server revision differs -> exit 2 and the hint, nothing written', async (t) => {
  const s = await setup(t);
  const dir = await s.pulled();
  fs.appendFileSync(path.join(dir, 'deck.md'), '\nmine\n');
  s.deck.revision = 4;
  const r = await s.run(['push'], { cwd: dir });
  assert.equal(r.code, 2);
  assert.match(r.stdout, /pull --merge/);
  assert.equal(s.writes().length, 0);
});

test('push: a 409 from the save itself is exit 2 with the hint', async (t) => {
  const s = await setup(t, { raceOnPut: true });
  const dir = await s.pulled();
  fs.appendFileSync(path.join(dir, 'deck.md'), '\nmine\n');
  const r = await s.run(['push'], { cwd: dir });
  assert.equal(r.code, 2);
  assert.match(r.stdout, /moved on to revision 2 by Someone/);
  assert.match(r.stdout, /pull --merge/);
  assert.equal(state(dir).revision, 1);
});

test('push: 422 DECK_INVALID is reported with its slide, exit 1, local files untouched', async (t) => {
  const s = await setup(t, { lenientRender: true });
  const dir = await s.pulled();
  fs.appendFileSync(path.join(dir, 'deck.md'), '\nBROKEN\n');
  const r = await s.run(['push'], { cwd: dir });
  assert.equal(r.code, 1);
  assert.match(r.stderr, /refused the deck: slide 2: Broken slide/);
  assert.equal(state(dir).revision, 1);
  assert.match(read(dir, 'deck.md'), /BROKEN/);
});

test('push: new images are uploaded, recorded at once, and a retry after a failed save does not upload them twice', async (t) => {
  const s = await setup(t, { failPut: true });
  const dir = await s.pulled();
  fs.mkdirSync(path.join(dir, 'images'));
  fs.writeFileSync(path.join(dir, 'images', 'n.png'), PNG);
  fs.writeFileSync(path.join(dir, 'images', 'unused.png'), PNG);
  fs.appendFileSync(path.join(dir, 'deck.md'), '\n![](images/n.png)\n');
  const first = await s.run(['push'], { cwd: dir });
  assert.equal(first.code, 1);
  assert.equal(s.reqs((l) => l.method === 'POST' && l.path.endsWith('/assets')).length, 1);
  assert.ok(state(dir).assets['images/n.png']);
  assert.ok(!state(dir).assets['images/unused.png']);
  assert.equal(state(dir).revision, 1);
  const second = await s.run(['push'], { cwd: dir });
  assert.equal(second.code, 0, second.all);
  assert.equal(s.reqs((l) => l.method === 'POST' && l.path.endsWith('/assets')).length, 1);
  assert.deepEqual([...s.deck.assets.keys()], ['images/n.png']);
  assert.equal(state(dir).revision, 2);
});

test('push: a changed image under an existing path stops it (nothing uploaded or saved)', async (t) => {
  const s = await setup(t);
  s.deck.assets.set('images/a.png', PNG);
  const dir = await s.pulled();
  fs.writeFileSync(path.join(dir, 'images', 'a.png'), PNG2);
  fs.appendFileSync(path.join(dir, 'deck.md'), '\nmore\n');
  const r = await s.run(['push'], { cwd: dir });
  assert.equal(r.code, 1);
  assert.match(r.stderr, /changed under an existing path: images\/a\.png/);
  assert.match(r.stderr, /new file name/);
  assert.equal(s.writes().length, 0);
});

test('push: when the server stores an image under another path, it stops before the save', async (t) => {
  const s = await setup(t, { alwaysSuffix: true });
  const dir = await s.pulled();
  fs.mkdirSync(path.join(dir, 'images'));
  fs.writeFileSync(path.join(dir, 'images', 'n.png'), PNG);
  fs.appendFileSync(path.join(dir, 'deck.md'), '\n![](images/n.png)\n');
  const r = await s.run(['push'], { cwd: dir });
  assert.equal(r.code, 1);
  assert.match(r.stderr, /images\/n\.png as images\/n-2\.png/);
  assert.equal(s.reqs((l) => l.method === 'PUT').length, 0);
  assert.equal(s.deck.revision, 1);
  assert.ok(!state(dir).assets['images/n.png']);
});

test('push: a symlinked image is refused', async (t) => {
  const s = await setup(t);
  const dir = await s.pulled();
  const outside = tmp();
  fs.writeFileSync(path.join(outside, 'o.png'), PNG);
  fs.mkdirSync(path.join(dir, 'images'));
  fs.symlinkSync(path.join(outside, 'o.png'), path.join(dir, 'images', 'o.png'));
  fs.appendFileSync(path.join(dir, 'deck.md'), '\n![](images/o.png)\n');
  const r = await s.run(['push'], { cwd: dir });
  assert.equal(r.code, 1);
  assert.match(r.stdout, /symlink/);
  assert.equal(s.writes().length, 0);
});

test('push: slide shift in a deck used in a course needs --allow-shift; text edits and decks without courses do not', async (t) => {
  const s = await setup(t, { courses: 2 });
  const dir = await s.pulled();
  const base = read(dir, 'deck.md');
  fs.writeFileSync(path.join(dir, 'deck.md'), base.replace('Erster Punkt', 'Geaendert'));
  assert.equal((await s.run(['push'], { cwd: dir })).code, 0);
  fs.appendFileSync(path.join(dir, 'deck.md'), '\n---\n\n# Neue Folie\n');
  const stop = await s.run(['push'], { cwd: dir });
  assert.equal(stop.code, 1);
  assert.match(stop.stdout, /Warning: .*counted by slide number/);
  assert.match(stop.stderr, /--allow-shift/);
  assert.equal(s.deck.revision, 2);
  const dry = await s.run(['push', '--dry-run'], { cwd: dir });
  assert.equal(dry.code, 1);
  const go = await s.run(['push', '--allow-shift'], { cwd: dir });
  assert.equal(go.code, 0, go.all);
  assert.equal(s.deck.revision, 3);
  // a slide turning into an exercise slide changes the kinds
  fs.appendFileSync(path.join(dir, 'deck.md'), '\n---\n\n```exercise\ntype: mc\n```\n');
  assert.equal((await s.run(['push', '--allow-shift'], { cwd: dir })).code, 0);
  fs.writeFileSync(path.join(dir, 'deck.md'), read(dir, 'deck.md').replace('Neue Folie', 'Anders'));
  assert.equal((await s.run(['push'], { cwd: dir })).code, 0);
  // no course: no warning
  s.srv.state.courses = 0;
  fs.appendFileSync(path.join(dir, 'deck.md'), '\n---\n\n# Noch eine\n');
  const free = await s.run(['push'], { cwd: dir });
  assert.equal(free.code, 0);
  assert.doesNotMatch(free.stdout, /Warning/);
});

test('push: reordered slides in a deck used in a course need --allow-shift; edits in place and decks without courses do not', async (t) => {
  const s = await setup(t, { courses: 1 });
  const slide = (n) => `# Folie ${n}\n\ntext ${n}`;
  const deckOf = (...ns) => '---\nmarp: true\n---\n\n' + ns.map(slide).join('\n\n---\n\n') + '\n';
  s.deck.markdown = deckOf(1, 2, 3, 4);
  const dir = await s.pulled();
  const put = (md) => fs.writeFileSync(path.join(dir, 'deck.md'), md);
  put(read(dir, 'deck.md').replace('text 1', 'edited 1').replace('text 3', 'edited 3'));
  assert.equal((await s.run(['push'], { cwd: dir })).code, 0);
  const base = read(dir, 'deck.md');
  put(base.replace('# Folie 2\n\ntext 2', 'X').replace('# Folie 4\n\ntext 4', '# Folie 2\n\ntext 2').replace('X', '# Folie 4\n\ntext 4'));
  const stop = await s.run(['push'], { cwd: dir });
  assert.equal(stop.code, 1);
  assert.match(stop.stdout, /Warning: slides were moved and this deck is in 1 course/);
  assert.match(stop.stderr, /--allow-shift/);
  const rev = s.deck.revision;
  const go = await s.run(['push', '--allow-shift'], { cwd: dir });
  assert.equal(go.code, 0, go.all);
  assert.equal(s.deck.revision, rev + 1);
  // not in a course: no warning
  s.srv.state.courses = 0;
  put(read(dir, 'deck.md').replace('# Folie 2\n\ntext 2', 'X').replace('# Folie 1\n\nedited 1', '# Folie 2\n\ntext 2').replace('X', '# Folie 1\n\nedited 1'));
  const free = await s.run(['push'], { cwd: dir });
  assert.equal(free.code, 0, free.all);
  assert.doesNotMatch(free.stdout, /Warning/);
});

// ---------- pull --merge ----------

test('pull --merge: clean merge of server and local edits; exit 0; base and revision updated', async (t) => {
  const s = await setup(t);
  s.deck.markdown = '---\nmarp: true\n---\n\nline one\n\nline two\n\nline three\n';
  const dir = await s.pulled();
  fs.writeFileSync(path.join(dir, 'deck.md'), read(dir, 'deck.md').replace('line one', 'LOCAL one'));
  s.deck.markdown = s.deck.markdown.replace('line three', 'SERVER three');
  s.deck.revision = 2;
  const r = await s.run(['pull', '--merge'], { cwd: dir });
  assert.equal(r.code, 0, r.all);
  assert.match(read(dir, 'deck.md'), /LOCAL one[\s\S]*SERVER three/);
  assert.equal(read(dir, '.slidebuddy', 'base.md'), s.deck.markdown);
  assert.equal(state(dir).revision, 2);
  assert.equal((await s.run(['push'], { cwd: dir })).code, 0);
  assert.match(s.deck.markdown, /LOCAL one/);
  assert.match((await s.run(['pull', '--merge'], { cwd: dir })).stdout, /up to date/);
});

test('pull --merge: conflict exits 2, leaves labelled markers and a copy of your version; resolving makes push work', async (t) => {
  const s = await setup(t);
  s.deck.markdown = 'a\n\nb\n\nc\n';
  const dir = await s.pulled();
  const mine = 'a\n\nLOCAL\n\nc\n';
  fs.writeFileSync(path.join(dir, 'deck.md'), mine);
  s.deck.markdown = 'a\n\nSERVER\n\nc\n';
  s.deck.revision = 3;
  const r = await s.run(['pull', '--merge'], { cwd: dir });
  assert.equal(r.code, 2, r.all);
  assert.match(r.stdout, /CONFLICT: 1 conflicting section/);
  const merged = read(dir, 'deck.md');
  assert.match(merged, /^<<<<<<< slidebuddy: local$/m);
  assert.match(merged, /^>>>>>>> slidebuddy: server r3$/m);
  assert.equal(read(dir, '.slidebuddy', 'deck.local.md'), mine);
  assert.equal(state(dir).revision, 3);
  assert.equal(read(dir, '.slidebuddy', 'base.md'), s.deck.markdown);
  // markers block pull --merge and push
  assert.equal((await s.run(['pull', '--merge'], { cwd: dir })).code, 1);
  const stop = await s.run(['push'], { cwd: dir });
  assert.equal(stop.code, 1);
  assert.match(stop.stderr, /merge markers/);
  fs.writeFileSync(path.join(dir, 'deck.md'), 'a\n\nBOTH\n\nc\n');
  const ok = await s.run(['push'], { cwd: dir });
  assert.equal(ok.code, 0, ok.all);
  assert.equal(s.deck.markdown, 'a\n\nBOTH\n\nc\n');
});

test('pull --merge: fast-forwards when there are no local edits and downloads new images', async (t) => {
  const s = await setup(t);
  const dir = await s.pulled();
  s.deck.markdown += '\nserver\n';
  s.deck.assets.set('images/s.png', PNG);
  s.deck.revision = 2;
  const r = await s.run(['pull', '--merge'], { cwd: dir });
  assert.equal(r.code, 0, r.all);
  assert.match(r.stdout, /Updated to revision 2/);
  assert.deepEqual(fs.readFileSync(path.join(dir, 'images', 's.png')), PNG);
  assert.ok(state(dir).assets['images/s.png']);
  assert.ok(!fs.existsSync(path.join(dir, '.slidebuddy', 'deck.local.md')));
});
