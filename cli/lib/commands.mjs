import fs from 'node:fs';
import path from 'node:path';
import { Api, ApiError } from './api.mjs';
import { CliError, atomicWrite, clean, sha256 } from './util.mjs';
import { checkAssetPath, checkSlug, assetPathProblem, listLocalImages, readRegularFile, referencedImages, resolveInside } from './paths.mjs';
import { checkToken, normaliseUrl, resolveCredentials, writeConfig } from './config.mjs';
import { mergeThreeWay, unifiedDiff } from './merge.mjs';
import { splitSlides, structureChange } from './separators.mjs';
import { buildPreviewHtml, findChrome, screenshots } from './preview.mjs';
import {
  MAX_MARKDOWN_BYTES, META, deckText, hasMarkers, hasState, metaDir, readBase, readDeck, readState, writeBase, writeDeck, writeMetaFile, writeState,
} from './workcopy.mjs';

const makeApi = (ctx, creds) => new Api({ ...creds, fetchImpl: ctx.fetch });

// ---------- shared helpers ----------

/** Working copy in `dir` plus an API client; refuses when the copy belongs to another server than the configured one. */
function openWork(ctx, dir) {
  const root = path.resolve(ctx.cwd, dir ?? '.');
  const state = readState(root);
  const creds = resolveCredentials(ctx.env);
  if (normaliseUrl(state.url) !== creds.url) {
    throw new CliError(`This working copy belongs to ${state.url}, but the configured server is ${creds.url}. Nothing was sent.`);
  }
  return { dir: fs.realpathSync(root), state, api: makeApi(ctx, creds) };
}

function readLocalDeck(dir) {
  const buf = readDeck(dir);
  if (!buf) throw new CliError('deck.md is missing.');
  if (buf.length > MAX_MARKDOWN_BYTES) throw new CliError('deck.md is larger than 1 MB.');
  return { buf, text: deckText(buf) };
}

/** Local image files against the state and the images deck.md refers to. */
function scanImages(dir, state, markdown) {
  const { files, links } = listLocalImages(dir);
  const fresh = []; // new files: { path, abs, sha, referenced }
  const changed = [];
  const refs = new Set(referencedImages(markdown));
  for (const [p, abs] of files) {
    const sha = sha256(readRegularFile(abs, p));
    if (state.assets[p] === undefined) fresh.push({ path: p, abs, sha, referenced: refs.has(p) });
    else if (state.assets[p] !== sha) changed.push(p);
  }
  const problems = [];
  const warnings = [];
  for (const r of refs) {
    const bad = assetPathProblem(r);
    if (bad) problems.push(`image ${clean(r, 100)}: path not allowed (${bad})`);
    else if (links.has(r)) problems.push(`image ${r}: is a symlink; use a regular file inside the working copy`);
    else if (!files.has(r)) {
      if (state.assets[r] === undefined) problems.push(`image ${r}: referenced but not found locally`);
      else warnings.push(`image ${r}: not present locally (the server has it)`);
    }
  }
  return { fresh, changed, problems, warnings };
}

async function renderCheck(api, slug, markdown) {
  const out = [];
  try {
    const r = await api.render(slug, markdown, 1);
    for (const e of r.errors ?? []) out.push(e.slide == null ? `deck: ${clean(e.message)}` : `slide ${e.slide}: ${clean(e.message)}`);
  } catch (err) {
    if (err instanceof ApiError && err.status === 400) out.push(clean(err.message));
    else throw err;
  }
  return out;
}


function describe(rev) {
  return `revision ${rev}`;
}

// ---------- login ----------

export async function login(ctx, { positionals }) {
  if (positionals.length !== 1) throw new CliError('Usage: slidebuddy login <https://domain>   (the token is read from stdin)');
  const url = normaliseUrl(positionals[0]);
  const token = checkToken(await ctx.readSecret('Token: '));
  const api = makeApi(ctx, { url, token });
  let decks;
  try {
    decks = await api.listDecks();
  } catch (err) {
    if (err instanceof ApiError && err.status === 401) throw new CliError('The server rejected the token.');
    throw err;
  }
  writeConfig(ctx.env, { url, token });
  ctx.out(`Logged in to ${url} (${decks.length} deck${decks.length === 1 ? '' : 's'} visible).`);
}

// ---------- list / new ----------

export async function list(ctx, { values }) {
  const api = makeApi(ctx, resolveCredentials(ctx.env));
  const decks = await api.listDecks();
  if (values.json) return ctx.out(JSON.stringify(decks, null, 2));
  if (decks.length === 0) return ctx.out('No decks.');
  const rows = [['SLUG', 'FOLDER', 'TITLE', 'SLIDES', 'COURSES', 'LAST EDIT', 'ERROR']];
  for (const d of decks) {
    const edit = d.updatedAt ? `${String(d.updatedAt).slice(0, 16).replace('T', ' ')} ${d.updatedVia === 'agent' ? '(agent)' : d.updatedBy ? `(${d.updatedBy})` : ''}` : '';
    rows.push([d.slug, d.folder || '-', d.title, `${d.slideCount}`, `${d.courses ?? 0}`, edit.trim(), d.error ?? ''].map((c) => clean(c, 80)));
  }
  const widths = rows[0].map((_, i) => Math.max(...rows.map((r) => r[i].length)));
  for (const r of rows) ctx.out(r.map((c, i) => (i === r.length - 1 ? c : c.padEnd(widths[i]))).join('  ').trimEnd());
}

export async function newDeck(ctx, { values }) {
  const title = values.title?.trim();
  if (!title) throw new CliError('Usage: slidebuddy new --title <title> [--folder <folder>]');
  const api = makeApi(ctx, resolveCredentials(ctx.env));
  const deck = await api.createDeck({ title, folder: values.folder });
  checkSlug(deck.slug);
  ctx.out(`Created deck ${deck.slug}.`);
  await pullFresh(ctx, api, deck.slug, path.resolve(ctx.cwd, deck.slug));
}

// ---------- pull ----------

/** Downloads the server's images that are not here yet. Never overwrites a different local file. */
async function fetchImages(api, slug, dir, assets, state) {
  if (!Array.isArray(assets) || assets.length > 2000) throw new CliError('Unexpected asset list from the server.');
  const paths = assets.map((a) => checkAssetPath(a?.path));
  const exists = fs.existsSync(dir);
  const out = [];
  for (const p of paths) {
    let local = null;
    if (exists) {
      const abs = resolveInside(dir, p);
      if (fs.existsSync(abs)) local = sha256(readRegularFile(abs, p));
    }
    if (local && state?.assets[p] === local) continue;
    const bytes = await api.downloadAsset(slug, p);
    const sha = sha256(bytes);
    if (local === sha) {
      out.push({ path: p, sha, bytes: null });
      continue;
    }
    if (local) throw new CliError(`The local file ${p} differs from the server's image at that path. Rename or remove it and pull again.`);
    out.push({ path: p, sha, bytes });
  }
  return out;
}

function writeImages(dir, images, state) {
  for (const img of images) {
    if (img.bytes) {
      const abs = resolveInside(dir, img.path);
      fs.mkdirSync(path.dirname(abs), { recursive: true });
      atomicWrite(abs, img.bytes);
    }
    state.assets[img.path] = img.sha;
  }
}

async function pullFresh(ctx, api, slug, dir) {
  checkSlug(slug);
  let state = null;
  if (fs.existsSync(dir)) {
    if (!fs.lstatSync(dir).isDirectory()) throw new CliError(`${dir} is not a directory.`);
    if (hasState(dir)) {
      state = readState(dir);
      if (state.slug !== slug) throw new CliError(`${dir} holds deck ${state.slug}, not ${slug}.`);
      if (normaliseUrl(state.url) !== api.url) throw new CliError(`${dir} belongs to ${state.url}, but the configured server is ${api.url}.`);
      const deck = readDeck(dir);
      if (deck && !deck.equals(readBase(dir))) {
        throw new CliError('deck.md has local changes. Use `slidebuddy pull --merge` to merge the server version, or push first.');
      }
    } else if (fs.readdirSync(dir).length > 0) {
      throw new CliError(`${dir} exists and is not an empty SlideBuddy working copy.`);
    }
  }
  const src = await api.getSource(slug);
  if (src.slug !== slug || typeof src.markdown !== 'string' || !Number.isSafeInteger(src.revision)) throw new CliError('Unexpected answer from the server.');
  const images = await fetchImages(api, slug, dir, src.assets, state);
  fs.mkdirSync(dir, { recursive: true });
  const next = { url: api.url, slug, revision: src.revision, assets: { ...(state?.assets ?? {}) } };
  const md = Buffer.from(src.markdown, 'utf8');
  writeImages(dir, images, next);
  writeDeck(dir, md);
  writeBase(dir, md);
  writeState(dir, next);
  const n = splitSlides(src.markdown).length;
  ctx.out(`Pulled ${slug} (${describe(src.revision)}, ${n} slide${n === 1 ? '' : 's'}, ${Object.keys(next.assets).length} image${Object.keys(next.assets).length === 1 ? '' : 's'}) into ${path.relative(ctx.cwd, dir) || '.'}`);
  if (src.error) ctx.out(`Note: the server copy does not render: slide ${src.error.slide ?? '-'}: ${clean(src.error.message)}`);
}

async function pullMerge(ctx, dirArg, slugArg) {
  const { dir, state, api } = openWork(ctx, dirArg);
  if (slugArg && slugArg !== state.slug) throw new CliError(`${dir} holds deck ${state.slug}, not ${slugArg}.`);
  const localBuf = readDeck(dir);
  if (!localBuf) throw new CliError('deck.md is missing.');
  const baseBuf = readBase(dir);
  if (hasMarkers(localBuf.toString('utf8'))) throw new CliError('deck.md still has merge markers (<<<<<<< slidebuddy: ...). Resolve them first.');
  const src = await api.getSource(state.slug);
  if (src.slug !== state.slug || typeof src.markdown !== 'string' || !Number.isSafeInteger(src.revision)) throw new CliError('Unexpected answer from the server.');
  const serverBuf = Buffer.from(src.markdown, 'utf8');
  const images = await fetchImages(api, state.slug, dir, src.assets, state);
  const next = { ...state, assets: { ...state.assets }, revision: src.revision };
  if (src.revision === state.revision && images.length === 0) {
    ctx.out(`Already up to date (${describe(state.revision)}).`);
    return;
  }
  let merged = localBuf;
  let conflicts = 0;
  if (localBuf.equals(baseBuf)) merged = serverBuf;
  else if (!serverBuf.equals(baseBuf) && !serverBuf.equals(localBuf)) {
    // Your version is kept aside first, so nothing is lost wherever this stops.
    writeMetaFile(dir, 'deck.local.md', localBuf);
    ({ merged, conflicts } = await mergeThreeWay({ local: localBuf, base: baseBuf, server: serverBuf, serverRevision: src.revision }));
  }
  writeImages(dir, images, next);
  if (!merged.equals(localBuf)) writeDeck(dir, merged);
  writeBase(dir, serverBuf);
  writeState(dir, next);
  if (conflicts > 0) {
    ctx.out(`CONFLICT: ${conflicts} conflicting section${conflicts === 1 ? '' : 's'} in deck.md, marked between "<<<<<<< slidebuddy: local" and ">>>>>>> slidebuddy: server r${src.revision}".`);
    ctx.out(`Resolve them, remove the markers, then run \`slidebuddy push\`. Your version before the merge: ${META}/deck.local.md`);
    throw new CliError('Merge conflicts.', 2);
  }
  ctx.out(merged.equals(serverBuf) ? `Updated to ${describe(src.revision)}.` : `Merged ${describe(src.revision)} with your changes. Run \`slidebuddy check\` and \`slidebuddy push\`.`);
}

export async function pull(ctx, { values, positionals }) {
  if (values.merge) {
    if (positionals.length > 2) throw new CliError('Usage: slidebuddy pull --merge [dir]');
    const [a, b] = positionals;
    return b ? pullMerge(ctx, b, a) : pullMerge(ctx, a, undefined);
  }
  if (positionals.length < 1 || positionals.length > 2) throw new CliError('Usage: slidebuddy pull <slug> [dir]   |   slidebuddy pull --merge [dir]');
  const slug = checkSlug(positionals[0]);
  const api = makeApi(ctx, resolveCredentials(ctx.env));
  await pullFresh(ctx, api, slug, path.resolve(ctx.cwd, positionals[1] ?? slug));
}

// ---------- status / diff ----------

export async function status(ctx, { values }) {
  const { dir, state, api } = openWork(ctx, values.C);
  const deck = readLocalDeck(dir);
  const base = readBase(dir);
  const lines = [`${state.slug} (${describe(state.revision)})`];
  const modified = !deck.buf.equals(base);
  lines.push(`deck.md: ${hasMarkers(deck.text) ? 'has unresolved merge markers' : modified ? 'modified' : 'unchanged'}`);
  const img = scanImages(dir, state, deck.text);
  const newRef = img.fresh.filter((f) => f.referenced).map((f) => f.path);
  const unused = img.fresh.filter((f) => !f.referenced).map((f) => f.path);
  lines.push(`images: ${newRef.length} new${newRef.length ? ` (${newRef.join(', ')})` : ''}, ${img.changed.length} changed${img.changed.length ? ` (${img.changed.join(', ')}; images are never replaced, use a new file name)` : ''}`);
  if (unused.length) lines.push(`not referenced in deck.md, will not be uploaded: ${unused.join(', ')}`);
  for (const p of img.problems) lines.push(`problem: ${p}`);
  for (const w of img.warnings) lines.push(`note: ${w}`);
  const src = await api.getSource(state.slug);
  if (src.revision === state.revision) lines.push('server: unchanged');
  else lines.push(`server: moved on to ${describe(src.revision)}${src.updatedBy ? ` by ${clean(src.updatedBy, 60)}` : ''}${src.updatedVia === 'agent' ? ' (agent)' : ''}; run \`slidebuddy pull --merge\``);
  for (const l of lines) ctx.out(l);
}

export async function diff(ctx, { values }) {
  const { dir } = openWork(ctx, values.C);
  const text = await unifiedDiff(path.join(metaDir(dir), 'base.md'), path.join(dir, 'deck.md'), 'base.md', 'deck.md');
  ctx.out(text === '' ? 'No changes.' : text.replace(/\n$/, ''));
}

// ---------- check ----------

export async function check(ctx, { values }) {
  const { dir, state, api } = openWork(ctx, values.C);
  const deck = readLocalDeck(dir);
  const problems = [...(await renderCheck(api, state.slug, deck.text)), ...scanImages(dir, state, deck.text).problems];
  if (hasMarkers(deck.text)) problems.push('deck.md has unresolved merge markers');
  if (problems.length === 0) return ctx.out(`OK: ${splitSlides(deck.text).length} slides render.`);
  for (const p of problems) ctx.out(p);
  throw new CliError(`${problems.length} problem${problems.length === 1 ? '' : 's'} found.`);
}

// ---------- preview ----------

export async function preview(ctx, { values }) {
  if (Boolean(values.all) === (values.slide !== undefined)) throw new CliError('Usage: slidebuddy preview --slide <n> | --all');
  const { dir, state, api } = openWork(ctx, values.C);
  const deck = readLocalDeck(dir);
  const total = splitSlides(deck.text).length;
  let numbers;
  if (values.all) numbers = Array.from({ length: total }, (_, i) => i + 1);
  else {
    if (!/^[1-9][0-9]{0,4}$/.test(values.slide)) throw new CliError('--slide needs a slide number (1-based).');
    numbers = [Number(values.slide)];
  }
  const outDir = path.join(metaDir(dir), 'preview');
  fs.mkdirSync(outDir, { recursive: true, mode: 0o700 });
  const jobs = [];
  let failed = 0;
  for (const n of numbers) {
    const r = await api.render(state.slug, deck.text, n);
    const errs = (r.errors ?? []).filter((e) => e.slide === n || e.slide == null);
    if (errs.length || !r.html) {
      failed++;
      ctx.out(`slide ${n}: ${errs.length ? clean(errs[0].message) : 'did not render'}`);
      continue;
    }
    const html = path.join(outDir, `slide-${n}.html`);
    atomicWrite(html, buildPreviewHtml({ html: r.html, css: r.css, slug: state.slug, dir }));
    jobs.push({ n, kind: r.kind, html, png: path.join(outDir, `slide-${n}.png`) });
  }
  const chrome = findChrome(ctx.env);
  if (jobs.length && chrome) {
    for (const j of jobs) fs.rmSync(j.png, { force: true });
    await screenshots(chrome, jobs);
    for (const j of jobs) ctx.out(`slide ${j.n} (${j.kind}): ${j.png}`);
  } else if (jobs.length) {
    for (const j of jobs) ctx.out(`slide ${j.n} (${j.kind}): ${j.html}`);
    ctx.out('Chrome was not found (set CHROME_PATH), so only the HTML files were written; no PNG.');
  }
  if (failed) throw new CliError(`${failed} slide${failed === 1 ? '' : 's'} did not render.`);
}

// ---------- push ----------

const DIFF_LINES = 300;

export async function push(ctx, { values }) {
  const { dir, state, api } = openWork(ctx, values.C);
  const deck = readLocalDeck(dir);
  const baseBuf = readBase(dir);
  const baseText = baseBuf.toString('utf8');
  if (hasMarkers(deck.text)) throw new CliError('deck.md has unresolved merge markers (<<<<<<< slidebuddy: ...). Resolve them first.');
  const img = scanImages(dir, state, deck.text);
  const problems = [...(await renderCheck(api, state.slug, deck.text)), ...img.problems];
  if (problems.length) {
    for (const p of problems) ctx.out(p);
    throw new CliError('The deck has problems; nothing was pushed.');
  }
  const entry = (await api.listDecks()).find((d) => d.slug === state.slug);
  if (!entry) throw new CliError(`Deck ${state.slug} was not found on the server (deleted?).`);
  if (entry.revision !== state.revision) {
    ctx.out(`The server has ${describe(entry.revision)}, your copy is based on ${describe(state.revision)}. Run \`slidebuddy pull --merge\`, then push again.`);
    throw new CliError('The deck changed on the server.', 2);
  }
  const textChanged = !deck.buf.equals(baseBuf);
  const upload = img.fresh.filter((f) => f.referenced);
  if (textChanged) {
    const d = await unifiedDiff(path.join(metaDir(dir), 'base.md'), path.join(dir, 'deck.md'), `server ${describe(state.revision)}`, 'deck.md');
    const lines = d.replace(/\n$/, '').split('\n');
    ctx.out(lines.slice(0, DIFF_LINES).join('\n'));
    if (lines.length > DIFF_LINES) ctx.out(`... ${lines.length - DIFF_LINES} more diff lines`);
  }
  for (const f of upload) ctx.out(`new image: ${f.path}`);
  if (!textChanged && upload.length === 0 && img.changed.length === 0) return ctx.out('Nothing to push.');
  if (img.changed.length) {
    throw new CliError(`Image${img.changed.length > 1 ? 's' : ''} changed under an existing path: ${img.changed.join(', ')}. The server never replaces images; save it under a new file name and use that in deck.md.`);
  }
  const change = entry.courses > 0 ? structureChange(baseText, deck.text) : null;
  if (change) {
    const what = { count: 'the number of slides changed', kind: 'the kind of a slide (plain or exercise) changed', moved: 'slides were moved' }[change];
    ctx.out(`Warning: ${what} and this deck is in ${entry.courses} course${entry.courses === 1 ? '' : 's'}. Unlocked slides and review codes are counted by slide number, so inserting, removing or reordering slides changes what students see in review.`);
    if (!values['allow-shift']) {
      if (values['dry-run'] || !ctx.interactive || !(await ctx.confirm('Push anyway? [y/N] '))) {
        throw new CliError('Not pushed: slides shifted in a deck that is used in a course. Ask the teacher, then pass --allow-shift.');
      }
    }
  }
  if (values['dry-run']) return ctx.out('Dry run: nothing was uploaded or saved.');

  const next = { ...state, assets: { ...state.assets } };
  for (const f of upload) {
    let res;
    try {
      res = await api.uploadAsset(state.slug, f.path, readRegularFile(f.abs, f.path));
    } catch (err) {
      if (err instanceof ApiError) throw new CliError(`Upload of ${f.path} failed: ${err.message}`);
      throw err;
    }
    checkAssetPath(res?.path);
    if (res.path !== f.path) {
      throw new CliError(`The server stored ${f.path} as ${res.path} because the path was taken. Nothing was saved. Use a new file name for the image and update deck.md.`);
    }
    next.assets[f.path] = f.sha;
    writeState(dir, next);
    ctx.out(`uploaded ${f.path}`);
  }
  if (!textChanged) return ctx.out('Images uploaded; deck.md is unchanged.');
  let res;
  try {
    res = await api.putSource(state.slug, deck.text, state.revision);
  } catch (err) {
    if (err instanceof ApiError && err.status === 409) {
      const who = err.body?.updatedBy ? ` by ${clean(err.body.updatedBy, 60)}${err.body.updatedVia === 'agent' ? ' (agent)' : ''}` : '';
      ctx.out(`The server moved on to ${describe(err.body?.revision ?? '?')}${who}. Run \`slidebuddy pull --merge\`, then push again.`);
      throw new CliError('The deck changed on the server.', 2);
    }
    if (err instanceof ApiError && err.status === 422) {
      const p = err.body?.problem;
      throw new CliError(`The server refused the deck: ${p ? (p.slide == null ? '' : `slide ${p.slide}: `) + clean(p.message) : err.message}`);
    }
    throw err;
  }
  if (res.error) throw new CliError(`The server stored the deck but it does not render: slide ${res.error.slide ?? '-'}: ${clean(res.error.message)}`);
  next.revision = res.revision;
  writeState(dir, next);
  writeBase(dir, deck.buf);
  ctx.out(`Pushed ${state.slug}: ${describe(res.revision)}, ${res.slideCount} slides (${res.exerciseSlideCount} with exercises).`);
}
