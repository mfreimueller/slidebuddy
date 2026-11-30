import fs from 'node:fs';
import path from 'node:path';
import { CliError } from './util.mjs';

// The image types the server accepts (backend/src/lib/decks/assets.ts).
export const IMAGE_EXT = new Set(['.png', '.jpg', '.jpeg', '.gif', '.svg', '.webp']);
export const MAX_ASSET_BYTES = 15 * 1024 * 1024;

export const validSlug = (s) => typeof s === 'string' && /^[a-z0-9-]+$/.test(s) && s.length <= 80;

export function checkSlug(s) {
  if (!validSlug(s)) throw new CliError('Invalid deck slug (a-z, 0-9 and - only).');
  return s;
}

/** Is `p` a path the server could have stored and that is safe to use below the working copy? */
export function assetPathProblem(p) {
  if (typeof p !== 'string' || p === '') return 'empty path';
  if (p.length > 255) return 'path too long';
  if (/[\u0000-\u001f\u007f]/.test(p)) return 'control characters';
  if (p.includes('\\')) return 'backslash';
  if (p.startsWith('/') || /^[A-Za-z]:/.test(p)) return 'absolute path';
  const segments = p.split('/');
  if (segments.some((s) => s === '')) return 'empty path segment';
  if (segments.some((s) => s.startsWith('.'))) return 'dot file or ".." segment';
  if (segments.length === 1 && p.toLowerCase() === 'deck.md') return 'reserved name';
  if (!IMAGE_EXT.has(path.extname(p).toLowerCase())) return 'not an image type the server allows';
  return null;
}

export function checkAssetPath(p) {
  const problem = assetPathProblem(p);
  if (problem) throw new CliError(`Refusing image path ${JSON.stringify(String(p).slice(0, 100))}: ${problem}.`);
  return p;
}

const inside = (root, p) => p === root || p.startsWith(root + path.sep);

/**
 * The absolute target of `rel` below `root`, refusing symlinks that leave `root` and a symlink as the final
 * component. Components that do not exist yet are fine (the caller creates them).
 */
export function resolveInside(root, rel) {
  const realRoot = fs.realpathSync(root);
  const segs = rel.split('/');
  let cur = realRoot;
  for (let i = 0; i < segs.length; i++) {
    const next = path.join(cur, segs[i]);
    let st;
    try {
      st = fs.lstatSync(next);
    } catch (err) {
      if (err.code === 'ENOENT') return path.join(cur, ...segs.slice(i));
      throw err;
    }
    const last = i === segs.length - 1;
    if (st.isSymbolicLink()) {
      let real;
      try {
        real = fs.realpathSync(next);
      } catch {
        throw new CliError(`Refusing ${rel}: dangling symlink.`);
      }
      if (last || !inside(realRoot, real)) throw new CliError(`Refusing ${rel}: it goes through a symlink.`);
      cur = real;
    } else {
      if (!last && !st.isDirectory()) throw new CliError(`Refusing ${rel}: ${segs.slice(0, i + 1).join('/')} is not a directory.`);
      cur = next;
    }
  }
  return cur;
}

/** Walks the working copy for image files. Dot entries are skipped; symlinks are reported, never followed. */
export function listLocalImages(root) {
  const files = new Map();
  const links = new Set();
  const walk = (abs, rel) => {
    for (const e of fs.readdirSync(abs, { withFileTypes: true })) {
      if (e.name.startsWith('.')) continue;
      const r = rel ? `${rel}/${e.name}` : e.name;
      if (e.isSymbolicLink()) {
        if (IMAGE_EXT.has(path.extname(e.name).toLowerCase())) links.add(r);
      } else if (e.isDirectory()) walk(path.join(abs, e.name), r);
      else if (e.isFile() && assetPathProblem(r) === null) files.set(r, path.join(abs, e.name));
    }
  };
  walk(root, '');
  return { files, links };
}

/** Reads a regular file (not a symlink) of at most MAX_ASSET_BYTES. */
export function readRegularFile(abs, label) {
  const st = fs.lstatSync(abs);
  if (!st.isFile()) throw new CliError(`${label} is not a regular file.`);
  if (st.size > MAX_ASSET_BYTES) throw new CliError(`${label} is larger than 15 MB.`);
  return fs.readFileSync(abs);
}

/** Local image paths a deck refers to (Markdown images, HTML src, CSS url()); remote and absolute ones are ignored. */
export function referencedImages(markdown) {
  const found = new Set();
  const add = (raw) => {
    let p = raw.trim().replace(/^<|>$/g, '');
    if (/^([a-z][a-z0-9+.-]*:|\/|#)/i.test(p)) return;
    p = p.split(/[?#]/)[0];
    try {
      p = decodeURI(p);
    } catch {
      /* keep as written */
    }
    p = p.replace(/^(\.\/)+/, '');
    if (IMAGE_EXT.has(path.extname(p).toLowerCase())) found.add(p);
  };
  for (const m of markdown.matchAll(/!\[[^\]]*\]\(\s*(<[^>]+>|[^)\s]+)/g)) add(m[1]);
  for (const m of markdown.matchAll(/\bsrc\s*=\s*["']([^"']+)["']/gi)) add(m[1]);
  for (const m of markdown.matchAll(/url\(\s*["']?([^"')\s]+)["']?\s*\)/gi)) add(m[1]);
  return [...found];
}
