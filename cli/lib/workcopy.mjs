import fs from 'node:fs';
import path from 'node:path';
import { CliError, atomicWrite } from './util.mjs';
import { checkAssetPath, validSlug } from './paths.mjs';

export const META = '.slidebuddy';
export const MAX_MARKDOWN_BYTES = 1024 * 1024;

export function metaDir(dir) {
  return path.join(dir, META);
}

function ensureMeta(dir) {
  const m = metaDir(dir);
  try {
    if (fs.lstatSync(m).isSymbolicLink()) throw new CliError(`${META} must not be a symlink.`);
  } catch (err) {
    if (err.code !== 'ENOENT') throw err;
    fs.mkdirSync(m, { recursive: true, mode: 0o700 });
  }
  return m;
}

export function hasState(dir) {
  try {
    return fs.lstatSync(path.join(metaDir(dir), 'state.json')).isFile();
  } catch {
    return false;
  }
}

export function readState(dir) {
  const file = path.join(metaDir(dir), 'state.json');
  let s;
  try {
    if (fs.lstatSync(metaDir(dir)).isSymbolicLink()) throw new CliError(`${META} must not be a symlink.`);
    s = JSON.parse(fs.readFileSync(file, 'utf8'));
  } catch (err) {
    if (err instanceof CliError) throw err;
    throw new CliError(`${dir} is not a SlideBuddy working copy (no readable ${META}/state.json).`);
  }
  const ok = s && typeof s.url === 'string' && validSlug(s.slug) && Number.isSafeInteger(s.revision) && s.assets && typeof s.assets === 'object' && !Array.isArray(s.assets);
  if (!ok) throw new CliError(`${META}/state.json is damaged.`);
  for (const [p, h] of Object.entries(s.assets)) {
    checkAssetPath(p);
    if (typeof h !== 'string' || !/^[0-9a-f]{64}$/.test(h)) throw new CliError(`${META}/state.json is damaged.`);
  }
  return { url: s.url, slug: s.slug, revision: s.revision, assets: { ...s.assets } };
}

export function writeState(dir, state) {
  ensureMeta(dir);
  const { url, slug, revision, assets } = state;
  atomicWrite(path.join(metaDir(dir), 'state.json'), JSON.stringify({ url, slug, revision, assets }, null, 2) + '\n');
}

export function readBase(dir) {
  try {
    return fs.readFileSync(path.join(metaDir(dir), 'base.md'));
  } catch {
    throw new CliError(`${META}/base.md is missing; pull the deck again into a new folder.`);
  }
}

export function writeBase(dir, data) {
  ensureMeta(dir);
  atomicWrite(path.join(metaDir(dir), 'base.md'), data);
}

export function writeMetaFile(dir, name, data) {
  ensureMeta(dir);
  atomicWrite(path.join(metaDir(dir), name), data);
}

/** deck.md as bytes; null if missing. */
export function readDeck(dir) {
  const file = path.join(dir, 'deck.md');
  try {
    const st = fs.lstatSync(file);
    if (!st.isFile()) throw new CliError('deck.md must be a regular file.');
    return fs.readFileSync(file);
  } catch (err) {
    if (err.code === 'ENOENT') return null;
    throw err;
  }
}

export function writeDeck(dir, data) {
  const file = path.join(dir, 'deck.md');
  try {
    if (fs.lstatSync(file).isSymbolicLink()) throw new CliError('deck.md must not be a symlink.');
  } catch (err) {
    if (err.code !== 'ENOENT') throw err;
  }
  atomicWrite(file, data);
}

/** Markdown text of a deck.md buffer; refuses what would not survive a round trip. */
export function deckText(buf) {
  const text = buf.toString('utf8');
  if (!Buffer.from(text, 'utf8').equals(buf)) throw new CliError('deck.md is not valid UTF-8.');
  return text;
}

export const MERGE_LOCAL = 'slidebuddy: local';
export const mergeServerLabel = (revision) => `slidebuddy: server r${revision}`;
const MARKERS = /^(<<<<<<< slidebuddy: local|>>>>>>> slidebuddy: server r\d+)\r?$/m;

export const hasMarkers = (text) => MARKERS.test(text);
