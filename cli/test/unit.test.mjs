import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { splitSlides, slideKinds, structureChanged, structureChange } from '../lib/separators.mjs';
import { assetPathProblem, checkSlug, resolveInside, referencedImages, listLocalImages } from '../lib/paths.mjs';
import { normaliseUrl, configPath, resolveCredentials, writeConfig, readConfig } from '../lib/config.mjs';
import { hasMarkers } from '../lib/workcopy.mjs';
import { mergeThreeWay } from '../lib/merge.mjs';
import { buildPreviewHtml, localiseAssets } from '../lib/preview.mjs';
import { atomicWrite, clean } from '../lib/util.mjs';
import { tmp } from './helpers.mjs';

test('separators: plain slides and front matter', () => {
  const md = '---\ntitle: x\n---\n\n# A\n\n---\n\n# B\n\n***\n\n# C\n';
  assert.equal(splitSlides(md).length, 3);
});

test('separators: --- in front matter, code fences and HTML comments are no separators', () => {
  const md = '---\ntitle: x\n---\n# A\n\n```md\n---\nnot a slide\n```\n\n<!--\n---\n-->\n\n~~~\n---\n~~~\n';
  assert.equal(splitSlides(md).length, 1);
});

test('separators: --- under a paragraph is a setext underline; in an HTML block it is HTML', () => {
  assert.equal(splitSlides('# A\n\ntext\n---\nmore\n').length, 1);
  assert.equal(splitSlides('<div>\n---\n</div>\n').length, 1);
  assert.equal(splitSlides('# A\n\n---\n\n# B\n').length, 2);
});

test('separators: a fence of 4 backticks is closed only by 4 or more', () => {
  assert.equal(splitSlides('````\n```\n---\n```\n````\n\n---\n\nx\n').length, 2);
});

test('slide kinds: exercise fence marks the slide, other fences do not', () => {
  const md = '# A\n\n---\n\n```exercise\ntype: mc\n```\n\n---\n\n```js\nx\n```\n';
  assert.deepEqual(slideKinds(md), ['slide', 'exercise', 'slide']);
});

test('structureChanged: number or kind, not text', () => {
  const a = '# A\n\n---\n\n# B\n';
  assert.equal(structureChanged(a, a.replace('# B', '# Changed')), false);
  assert.equal(structureChanged(a, a + '\n---\n\n# C\n'), true);
  assert.equal(structureChanged(a, '# A\n\n---\n\n```exercise\nq\n```\n'), true);
  assert.equal(structureChanged('# A\n\n---\n\n```js\n---\n```\n', '# A\n\n---\n\n```js\nx\n```\n'), false);
});

const deckOf = (...slides) => '---\nmarp: true\n---\n\n' + slides.join('\n\n---\n\n') + '\n';

test('structureChanged: moved slides', () => {
  const base = deckOf('# A\n\na', '# B\n\nb', '# C\n\nc', '# D\n\nd');
  assert.equal(structureChange(base, base), null);
  assert.equal(structureChange(base, deckOf('# B\n\nb', '# A\n\na', '# C\n\nc', '# D\n\nd')), 'moved'); // swap
  assert.equal(structureChange(base, deckOf('# B\n\nb', '# C\n\nc', '# D\n\nd', '# A\n\na')), 'moved'); // rotation
  assert.equal(structureChange(base, deckOf('# D\n\nd', '# A\n\na', '# B\n\nb', '# C\n\nc')), 'moved'); // one far
  assert.equal(structureChange(base, deckOf('# A\n\na', '# B\n\nb', '# C\n\nc')), 'count');
  assert.equal(structureChange(base, deckOf('# A\n\na', '# B\n\nb', '# C\n\nc', '```exercise\nq\n```')), 'kind');
  assert.equal(structureChanged(base, deckOf('# B\n\nb', '# A\n\na', '# C\n\nc', '# D\n\nd')), true);
});

test('structureChanged: edits in place are not moves', () => {
  const base = deckOf('# A\n\na', '# B\n\nb', '# C\n\nc', '# D\n\nd');
  assert.equal(structureChanged(base, deckOf('# A\n\nEDIT', '# B\n\nb', '# C\n\nc', '# D\n\nd')), false);
  assert.equal(structureChanged(base, deckOf('# A2', '# B2', '# C\n\nc', '# D2')), false);
  // an edit plus a swap of other slides is still a move
  assert.equal(structureChanged(base, deckOf('# A\n\nEDIT', '# C\n\nc', '# B\n\nb', '# D\n\nd')), true);
  // a moved slide that was also edited is not recognised
  assert.equal(structureChanged(base, deckOf('# B\n\nb EDIT', '# A\n\na', '# C\n\nc', '# D\n\nd')), true); // A and the rest still moved
  assert.equal(structureChanged(deckOf('# A', '# B'), deckOf('# B edited', '# A edited')), false);
});

test('structureChanged: repeated and empty slides are ignored; CRLF and trailing whitespace do not matter', () => {
  assert.equal(structureChanged(deckOf('# A', '# B', '# A', '# B', '# C'), deckOf('# B', '# A', '# B', '# A', '# C')), false);
  assert.equal(structureChanged(deckOf('', '# A', '', '# B'), deckOf('', '# A', '# C', '# B')), false); // an empty slide filled in
  assert.equal(structureChanged(deckOf('', '# A', '', ''), deckOf('# B', '# A', '', '')), false);
  assert.equal(structureChanged(deckOf('# A', '# B'), deckOf('# A', '# B').replace(/\n/g, '\r\n')), false);
  assert.equal(structureChanged(deckOf('# A  ', '# B'), deckOf('# A', '# B   ')), false);
  assert.equal(structureChanged(deckOf('# A', '# B'), deckOf('# B', '# A').replace(/\n/g, '\r\n')), true);
});

test('structureChanged: --- inside a code fence is no slide boundary for moves', () => {
  const code = '# Code\n\n```md\n---\nx\n---\n```';
  assert.equal(structureChanged(deckOf('# A', code, '# B'), deckOf('# A', code.replace('x', 'y'), '# B')), false);
  assert.equal(structureChanged(deckOf('# A', code, '# B'), deckOf('# B', code, '# A')), true);
});

test('slug and asset path rules', () => {
  assert.throws(() => checkSlug('../x'));
  assert.throws(() => checkSlug('A'));
  assert.throws(() => checkSlug(''));
  assert.doesNotThrow(() => checkSlug('git-1'));
  for (const bad of ['../a.png', 'a/../b.png', '/abs.png', 'a\\b.png', 'C:/x.png', '.slidebuddy/a.png', 'a/.hidden/b.png', 'images//a.png', 'a.txt', 'a.png/', 'deck.md', 'a\u0000.png', 'images/a.exe']) {
    assert.notEqual(assetPathProblem(bad), null, bad);
  }
  for (const ok of ['images/a.png', 'a.JPG', 'x/y/z.svg', 'a b.webp', 'a.jpeg', 'a.gif']) assert.equal(assetPathProblem(ok), null, ok);
});

test('resolveInside refuses symlinks that leave the directory', () => {
  const root = tmp();
  const outside = tmp();
  fs.symlinkSync(outside, path.join(root, 'images'));
  assert.throws(() => resolveInside(root, 'images/a.png'), /symlink/);
  fs.mkdirSync(path.join(root, 'real'));
  fs.symlinkSync(path.join(root, 'real'), path.join(root, 'alias'));
  assert.equal(resolveInside(root, 'alias/a.png'), path.join(root, 'real', 'a.png'));
  fs.writeFileSync(path.join(outside, 'f.png'), 'x');
  fs.symlinkSync(path.join(outside, 'f.png'), path.join(root, 'link.png'));
  assert.throws(() => resolveInside(root, 'link.png'), /symlink/);
  assert.equal(resolveInside(root, 'new/dir/a.png'), path.join(root, 'new', 'dir', 'a.png'));
});

test('listLocalImages skips dot entries and reports symlinks', () => {
  const root = tmp();
  fs.mkdirSync(path.join(root, '.slidebuddy'));
  fs.writeFileSync(path.join(root, '.slidebuddy', 'x.png'), 'x');
  fs.mkdirSync(path.join(root, 'images'));
  fs.writeFileSync(path.join(root, 'images', 'a.png'), 'x');
  fs.writeFileSync(path.join(root, 'notes.txt'), 'x');
  fs.symlinkSync(path.join(root, 'images', 'a.png'), path.join(root, 'link.png'));
  const { files, links } = listLocalImages(root);
  assert.deepEqual([...files.keys()], ['images/a.png']);
  assert.deepEqual([...links], ['link.png']);
});

test('referencedImages finds Markdown, HTML and CSS references and ignores remote ones', () => {
  const md = '![a](images/a.png) ![b](<my pic.png>) ![c](https://x.org/c.png) <img src="./d.jpg"> <div style="background:url(e.webp)"> ![x](/abs.png) mention of f.png in text ![z](images/a%20b.png "t")';
  assert.deepEqual(referencedImages(md).sort(), ['d.jpg', 'e.webp', 'images/a b.png', 'images/a.png', 'my pic.png'].sort());
});

test('URL rule: https, or http for localhost only; no credentials or query', () => {
  assert.equal(normaliseUrl('https://example.org/'), 'https://example.org');
  assert.equal(normaliseUrl('http://localhost:3000'), 'http://localhost:3000');
  assert.equal(normaliseUrl('http://127.0.0.1:3000/'), 'http://127.0.0.1:3000');
  assert.equal(normaliseUrl('http://[::1]:3000'), 'http://[::1]:3000');
  for (const bad of ['http://example.org', 'ftp://x', 'https://u:p@example.org', 'https://example.org?a=b', 'nonsense', 'http://localhost.evil.org', 'http://127.0.0.1.evil.org']) {
    assert.throws(() => normaliseUrl(bad), bad);
  }
});

test('config file: mode 0600 (also when it existed), directory 0700, token only for its own URL', () => {
  const home = tmp();
  const env = { HOME: home };
  const file = configPath(env);
  fs.mkdirSync(path.dirname(file), { recursive: true, mode: 0o755 });
  fs.writeFileSync(file, '{}', { mode: 0o644 });
  writeConfig(env, { url: 'https://a.example', token: 'sbp_12345678' });
  assert.equal(fs.statSync(file).mode & 0o777, 0o600);
  assert.equal(fs.statSync(path.dirname(file)).mode & 0o777, 0o700);
  fs.chmodSync(file, 0o644);
  assert.deepEqual(readConfig(env), { url: 'https://a.example', token: 'sbp_12345678' });
  assert.equal(fs.statSync(file).mode & 0o777, 0o600);
  assert.throws(() => resolveCredentials({ ...env, SLIDEBUDDY_URL: 'https://b.example' }), /only sent to its own server/);
  assert.deepEqual(resolveCredentials({ ...env, SLIDEBUDDY_URL: 'https://b.example', SLIDEBUDDY_TOKEN: 'sbp_envtoken1' }), { url: 'https://b.example', token: 'sbp_envtoken1' });
  assert.deepEqual(resolveCredentials({ ...env, SLIDEBUDDY_URL: 'https://a.example/' }), { url: 'https://a.example', token: 'sbp_12345678' });
});

test('hasMarkers only matches our labels', () => {
  assert.equal(hasMarkers('a\n<<<<<<< slidebuddy: local\nx\n=======\ny\n>>>>>>> slidebuddy: server r4\n'), true);
  assert.equal(hasMarkers('# Git\n\n<<<<<<< HEAD\nx\n=======\ny\n>>>>>>> feature\n'), false);
});

test('mergeThreeWay: clean merge, conflict with labels, byte exactness', async () => {
  const base = 'a\nb\nc\n';
  const clean1 = await mergeThreeWay({ local: 'A\nb\nc\n', base, server: 'a\nb\nC\n', serverRevision: 3 });
  assert.equal(clean1.conflicts, 0);
  assert.equal(clean1.merged.toString(), 'A\nb\nC\n');
  const bad = await mergeThreeWay({ local: 'a\nLOCAL\nc\n', base, server: 'a\nSERVER\nc\n', serverRevision: 7 });
  assert.equal(bad.conflicts, 1);
  const text = bad.merged.toString();
  assert.match(text, /^<<<<<<< slidebuddy: local$/m);
  assert.match(text, /^>>>>>>> slidebuddy: server r7$/m);
  assert.equal(hasMarkers(text), true);
  const crlf = await mergeThreeWay({ local: 'a\r\nb\r\nc\r\nx\r\n', base: 'a\r\nb\r\nc\r\n', server: 'z\r\nb\r\nc\r\n', serverRevision: 2 });
  assert.equal(crlf.merged.toString(), 'z\r\nb\r\nc\r\nx\r\n');
});

test('preview html: strict CSP, no scripts, remote loads or navigation tags, assets point to local files', () => {
  const dir = tmp();
  fs.mkdirSync(path.join(dir, 'images'));
  fs.writeFileSync(path.join(dir, 'images', 'a.png'), 'x');
  const html = '<section><img src="/api/decks/d/assets/images/a.png"><img src="/api/decks/d/assets/..%2Fx.png"><script>alert(1)</script><META http-equiv=refresh content="0;url=https://e.org"><base href="https://e.org/"><iframe src="https://e.org"></iframe></section>';
  const out = buildPreviewHtml({ html, css: 'a{background:url(/api/decks/d/assets/images/a.png)}</style><script>x</script>', slug: 'd', dir });
  assert.match(out, /http-equiv="Content-Security-Policy" content="default-src 'none'; img-src file: data:; style-src 'unsafe-inline' file: data:; font-src file: data:/);
  assert.ok(out.indexOf('Content-Security-Policy') < out.indexOf('<section'));
  assert.doesNotMatch(out, /<script|<iframe|<base|<\/script/i);
  assert.match(out, /<div class="marpit"><section>/); // the theme CSS selects div.marpit > ...
  assert.equal((out.match(/<meta/gi) ?? []).length, 2); // charset and CSP only
  assert.match(out, new RegExp(`file://${dir}/images/a\\.png`));
  assert.match(out, /src="data:,"/);
  assert.doesNotMatch(out, /\/api\/decks/);
});

test('localiseAssets refuses a symlink that leaves the working copy', () => {
  const dir = tmp();
  const outside = tmp();
  fs.writeFileSync(path.join(outside, 'secret.png'), 'x');
  fs.symlinkSync(outside, path.join(dir, 'images'));
  assert.equal(localiseAssets('/api/decks/d/assets/images/secret.png', 'd', dir), 'data:,');
});

test('atomicWrite leaves no temp file and replaces the target', () => {
  const dir = tmp();
  const f = path.join(dir, 'x');
  atomicWrite(f, 'one');
  atomicWrite(f, Buffer.from('two'));
  assert.equal(fs.readFileSync(f, 'utf8'), 'two');
  assert.deepEqual(fs.readdirSync(dir), ['x']);
});

test('clean strips control characters', () => {
  assert.equal(clean('a\u001b[31mb\nc'), 'a [31mb c');
});
