import { execFile } from 'node:child_process';
import { readFileSync, readdirSync, statSync } from 'node:fs';
import path from 'node:path';
import { promisify } from 'node:util';
import type { SQLInstance } from '../../db/sql.js';
import { assetContentType } from './assets.js';
import { DECK_FILE, assignSlugs, deckFolderOf, frontMatterSlug, skippedDir } from './discover.js';
import { splitExerciseSlides } from './split_exercises.js';
import { deckBlobHash, deckContentHash, type DeckAssetInput, type DeckStore } from './store.js';

// The import tool's logic (docs/spec-deck-editor.md §6): bulk-loads a folder of decks (a checkout of the
// deck repository) and its themes into the database. Re-runnable; never deletes.

const run = promisify(execFile);

export interface ImportOptions {
  /** Root of the deck folder (checkout of the deck repository). */
  dir: string;
  /** Theme CSS folder, absolute or relative to `dir`. Default `themes`. */
  themesDir?: string;
  dryRun?: boolean;
  /** Overwrite decks that were edited in the app since the last import. */
  force?: boolean;
  pinsFromGit?: boolean;
  /** Email of the registered teacher who owns the decks this run creates. Re-imports keep the members of existing decks. */
  ownerEmail?: string;
}

export type ImportStatus = 'new' | 'updated' | 'unchanged' | 'skipped' | 'error';

export interface ImportEntry {
  /** Deck slug, theme name or `slug@commit` for a pin. */
  name: string;
  status: ImportStatus;
  /** Folder of a deck. */
  folder?: string;
  message?: string;
  /** Slides of a deck that were split into one exercise each (only on `new` and `updated`). */
  slidesSplit?: number;
}

export interface ImportReport {
  decks: ImportEntry[];
  themes: ImportEntry[];
  pins: ImportEntry[];
  counts: Record<ImportStatus, number>;
  /** Slides split into one exercise each, in the decks that were written. */
  slidesSplit: number;
}

export interface FoundDeck {
  slug: string;
  /** Path of the deck's own directory below the root (where `deck.md` lives). */
  dir: string;
  /** Display grouping: the parent path of `dir` ('' for decks at the root or directly below it). */
  folder: string;
  markdown: string;
  assets: DeckAssetInput[];
}

export interface Found {
  themes: { name: string; css: string }[];
  decks: FoundDeck[];
  /** Decks that cannot be imported (invalid or duplicate slug). */
  errors: { folder: string; message: string }[];
}

// ---- Reading a folder ----

const isFile = (p: string) => statSync(p, { throwIfNoEntry: false })?.isFile() ?? false;

function deckFolders(root: string, rel = ''): string[] {
  const entries = readdirSync(path.join(root, rel), { withFileTypes: true });
  const found = entries.some((e) => e.isFile() && e.name === DECK_FILE) ? [rel] : [];
  for (const e of entries) if (e.isDirectory() && !skippedDir(e.name)) found.push(...deckFolders(root, rel ? `${rel}/${e.name}` : e.name));
  return found.sort();
}

/** Servable files of a deck folder, not descending into folders that are decks of their own. */
function assetsOf(root: string, folder: string, rel = ''): DeckAssetInput[] {
  const out: DeckAssetInput[] = [];
  const dir = path.join(root, folder, rel);
  for (const e of readdirSync(dir, { withFileTypes: true })) {
    const p = rel ? `${rel}/${e.name}` : e.name;
    if (e.isDirectory()) {
      if (!skippedDir(e.name) && !isFile(path.join(dir, e.name, DECK_FILE))) out.push(...assetsOf(root, folder, p));
    } else if (e.isFile() && assetContentType(p)) {
      out.push({ path: p, bytes: readFileSync(path.join(dir, e.name)) });
    }
  }
  return out;
}

/** Parent path of a deck directory: 'DBI/3xHIF/SQL/00_Intro' -> 'DBI/3xHIF/SQL', 'intro' -> ''. */
export const parentFolder = (dir: string): string => (dir.includes('/') ? dir.slice(0, dir.lastIndexOf('/')) : '');

const themeName = (css: string, file: string) => /@theme\s+(\S+)/.exec(css)?.[1] ?? file.replace(/\.css$/, '');

/** Decks (any folder with a deck.md) and theme CSS files below `dir`. */
export function readFolder(dir: string, themesDir = 'themes'): Found {
  if (!statSync(dir, { throwIfNoEntry: false })?.isDirectory()) throw new Error(`${dir} is not a directory.`);
  const themes: Found['themes'] = [];
  const themesPath = path.resolve(dir, themesDir);
  if (statSync(themesPath, { throwIfNoEntry: false })?.isDirectory()) {
    for (const f of readdirSync(themesPath).filter((n) => n.endsWith('.css')).sort()) {
      const css = readFileSync(path.join(themesPath, f), 'utf8');
      themes.push({ name: themeName(css, f), css });
    }
  }
  const sources = deckFolders(dir).map((folder) => ({ folder, markdown: readFileSync(path.join(dir, folder, DECK_FILE), 'utf8') }));
  const decks: FoundDeck[] = [];
  const errors: Found['errors'] = [];
  for (const [i, a] of assignSlugs(sources.map((s) => ({ path: s.folder, fmSlug: frontMatterSlug(s.markdown) }))).entries()) {
    const { folder, markdown } = sources[i]!;
    if (a.error) errors.push({ folder: folder || '.', message: a.error });
    else decks.push({ slug: a.slug, dir: folder, folder: parentFolder(folder), markdown, assets: assetsOf(dir, folder) });
  }
  return { themes, decks, errors };
}

// ---- Import ----

const assetMapOf = (assets: DeckAssetInput[]) => Object.fromEntries(assets.map((a) => [a.path, deckBlobHash(a.bytes)]));
const errText = (e: unknown) => (e instanceof Error ? e.message : String(e));

/** The teacher a new deck belongs to; a clear error when none is given or known. */
async function resolveOwner(db: SQLInstance, rawEmail: string | undefined): Promise<number> {
  const email = (rawEmail ?? '').trim().toLowerCase();
  if (!email) throw new Error('New decks need an owner: pass --owner <email> or set OWNERSHIP_ADMIN_EMAIL.');
  const row = (await db<{ id: number }[]>`SELECT id FROM teachers WHERE email = ${email}`)[0];
  if (!row) throw new Error(`Owner ${email} is not a registered teacher.`);
  return row.id;
}

function tally(report: Omit<ImportReport, 'counts' | 'slidesSplit'>): ImportReport {
  const counts: Record<ImportStatus, number> = { new: 0, updated: 0, unchanged: 0, skipped: 0, error: 0 };
  for (const e of [...report.decks, ...report.themes, ...report.pins]) counts[e.status]++;
  const slidesSplit = report.decks.reduce((n, e) => n + (e.slidesSplit ?? 0), 0);
  return { ...report, counts, slidesSplit };
}

interface ExistingDeck {
  id: number;
  folder: string;
  markdown: string;
  importedHash: string | null;
  deleted: boolean;
  updatedBy: number | null;
}

export async function importDecks(store: DeckStore, db: SQLInstance, opts: ImportOptions): Promise<ImportReport> {
  const found = readFolder(opts.dir, opts.themesDir);
  const dry = opts.dryRun === true;
  const themes: ImportEntry[] = [];
  const decks: ImportEntry[] = [];
  let owner: Promise<number> | undefined;
  // Resolved on the first new deck only: a re-import needs no owner.
  const ownerId = () => (owner ??= resolveOwner(db, opts.ownerEmail));

  // Themes first: decks render against them.
  const known = new Map((await db<{ name: string; css: string }[]>`SELECT name, css FROM deck_themes`).map((r) => [r.name, r.css]));
  for (const th of found.themes) {
    try {
      const status: ImportStatus = !known.has(th.name) ? 'new' : known.get(th.name) === th.css ? 'unchanged' : 'updated';
      if (status !== 'unchanged' && !dry) await store.upsertTheme(th.name, th.css);
      themes.push({ name: th.name, status });
    } catch (e) {
      themes.push({ name: th.name, status: 'error', message: errText(e) });
    }
  }

  for (const err of found.errors) decks.push({ name: err.folder, folder: err.folder, status: 'error', message: err.message });

  for (const found_ of found.decks) {
    // One exercise per slide: the git source may still have several; compare and store the split form.
    const split = splitExerciseSlides(found_.markdown);
    const deck: FoundDeck = split.slidesSplit > 0 ? { ...found_, markdown: split.markdown } : found_;
    const entry = (status: ImportStatus, message?: string): ImportEntry => ({
      name: deck.slug,
      folder: deck.folder,
      status,
      ...(message ? { message } : {}),
      ...(split.slidesSplit > 0 && (status === 'new' || status === 'updated') ? { slidesSplit: split.slidesSplit } : {}),
    });
    try {
      const rows = await db<{ id: number; folder: string; markdown: string; importedHash: string | null; deletedAt: Date | null; updatedBy: number | null }[]>`
        SELECT id, folder, markdown, imported_hash AS importedHash, deleted_at AS deletedAt, updated_by AS updatedBy FROM decks WHERE slug = ${deck.slug}
      `;
      const row: ExistingDeck | undefined = rows[0] && { ...rows[0], deleted: rows[0].deletedAt !== null };
      if (!row) {
        const ownerOfNew = await ownerId();
        if (!dry) {
          const res = await store.upsertDeckFromFiles({ slug: deck.slug, folder: deck.folder, markdown: deck.markdown, assets: deck.assets, source: 'import', ownerId: ownerOfNew });
          decks.push(entry('new', res.error));
          if (res.error) decks[decks.length - 1]!.status = 'error';
        } else decks.push(entry('new'));
        continue;
      }
      const assetRows = await db<{ path: string; sha256: string }[]>`SELECT path, sha256 FROM deck_assets WHERE deck_id = ${row.id}`;
      const current = deckContentHash(row.markdown, Object.fromEntries(assetRows.map((a) => [a.path, a.sha256])));
      const incoming = deckContentHash(deck.markdown, assetMapOf(deck.assets));
      if (incoming === current && !row.deleted) {
        if (row.folder === deck.folder) {
          decks.push(entry('unchanged'));
        } else if (!opts.force && row.updatedBy !== null) {
          decks.push(entry('skipped', 'moved in the app (use --force to overwrite the folder)'));
        } else {
          // Folder-only change: no new revision.
          if (!dry) await db`UPDATE decks SET folder = ${deck.folder} WHERE id = ${row.id}`;
          decks.push(entry('updated', `folder ${row.folder || '.'} -> ${deck.folder || '.'}`));
        }
        continue;
      }
      if (!opts.force && (row.deleted || row.importedHash !== current)) {
        decks.push(entry('skipped', row.deleted ? 'deleted in the app (use --force to restore it)' : 'edited in the app since the last import (use --force to overwrite)'));
        continue;
      }
      if (dry) {
        decks.push(entry('updated'));
        continue;
      }
      const res = await store.upsertDeckFromFiles({ slug: deck.slug, folder: deck.folder, markdown: deck.markdown, assets: deck.assets, source: 'import' });
      decks.push(res.error ? entry('error', res.error) : entry(res.changed ? 'updated' : 'unchanged'));
    } catch (e) {
      decks.push(entry('error', errText(e)));
    }
  }

  const pins = opts.pinsFromGit ? await importPins(store, db, opts.dir, found, dry) : [];
  return tally({ decks, themes, pins });
}

// ---- Pins from git ----

async function git(dir: string, args: string[]): Promise<Buffer> {
  const { stdout } = await run('git', ['-C', dir, ...args], { encoding: 'buffer', maxBuffer: 256 * 1024 * 1024 });
  return stdout;
}

interface CommitDeck {
  folder: string;
  markdown: string;
  files: string[];
}

/** Every deck in the tree of `commit`, by slug (same discovery rules as for a folder). */
async function decksAtCommit(dir: string, commit: string): Promise<Map<string, CommitDeck>> {
  const files = (await git(dir, ['ls-tree', '-r', '-z', '--name-only', commit])).toString('utf8').split('\0').filter(Boolean);
  const folders = files.map(deckFolderOf).filter((f): f is string => f !== null).sort();
  const folderSet = new Set(folders);
  const sources = await Promise.all(folders.map(async (folder) => ({ folder, markdown: (await git(dir, ['show', `${commit}:${folder ? `${folder}/` : ''}${DECK_FILE}`])).toString('utf8') })));
  const out = new Map<string, CommitDeck>();
  for (const [i, a] of assignSlugs(sources.map((s) => ({ path: s.folder, fmSlug: frontMatterSlug(s.markdown) }))).entries()) {
    if (a.error) continue;
    const { folder, markdown } = sources[i]!;
    const prefix = folder ? `${folder}/` : '';
    const own = files.filter((f) => {
      if (!f.startsWith(prefix)) return false;
      const rel = f.slice(prefix.length);
      const parts = rel.split('/');
      if (parts.slice(0, -1).some(skippedDir) || !assetContentType(rel)) return false;
      // Files of a nested deck belong to that deck.
      for (let n = 1; n < parts.length; n++) if (folderSet.has(prefix + parts.slice(0, n).join('/'))) return false;
      return true;
    });
    out.set(a.slug, { folder, markdown, files: own.map((f) => f.slice(prefix.length)) });
  }
  return out;
}

async function importPins(store: DeckStore, db: SQLInstance, dir: string, found: Found, dry: boolean): Promise<ImportEntry[]> {
  const pins = await db<{ slug: string; pinCommit: string }[]>`
    SELECT DISTINCT deck_slug AS slug, pinned_commit AS pinCommit FROM course_decks
    WHERE pinned_commit IS NOT NULL AND pinned_snapshot_id IS NULL ORDER BY deck_slug, pinned_commit
  `;
  const out: ImportEntry[] = [];
  const cache = new Map<string, Map<string, CommitDeck> | Error>();
  const inDb = new Set((await db<{ slug: string }[]>`SELECT slug FROM decks`).map((r) => r.slug));
  for (const { slug, pinCommit: commit } of pins) {
    const name = `${slug}@${commit.slice(0, 7)}`;
    try {
      let tree = cache.get(commit);
      if (!tree) {
        try {
          tree = await decksAtCommit(dir, commit);
        } catch (e) {
          tree = new Error(`commit ${commit} not readable in ${dir}: ${errText(e).split('\n')[0]}`);
        }
        cache.set(commit, tree);
      }
      if (tree instanceof Error) throw tree;
      const deck = tree.get(slug);
      if (!deck) throw new Error(`no deck "${slug}" at commit ${commit}`);
      if (!inDb.has(slug) && !(dry && found.decks.some((d) => d.slug === slug))) throw new Error(`deck "${slug}" is not in the database (import it first)`);
      if (dry) {
        out.push({ name, status: 'new', folder: deck.folder, message: 'would create a snapshot and pin it' });
        continue;
      }
      const prefix = deck.folder ? `${deck.folder}/` : '';
      const assets: DeckAssetInput[] = [];
      for (const rel of deck.files) assets.push({ path: rel, bytes: await git(dir, ['show', `${commit}:${prefix}${rel}`]) });
      const snapshotId = await store.createSnapshotFromFiles(slug, deck.markdown, assets);
      await db`UPDATE course_decks SET pinned_snapshot_id = ${snapshotId} WHERE deck_slug = ${slug} AND pinned_commit = ${commit} AND pinned_snapshot_id IS NULL`;
      out.push({ name, status: 'new', folder: deck.folder, message: `snapshot #${snapshotId}` });
    } catch (e) {
      out.push({ name, status: 'error', message: errText(e) });
    }
  }
  return out;
}

// ---- Output ----

/** The summary printed by the CLI. */
export function formatReport(report: ImportReport, opts: { dryRun?: boolean } = {}): string {
  const lines: string[] = [];
  const section = (title: string, entries: ImportEntry[], showUnchanged: boolean) => {
    const shown = entries.filter((e) => showUnchanged || e.status !== 'unchanged');
    if (shown.length === 0) return;
    lines.push(`${title}:`);
    for (const e of shown) lines.push(`  ${e.status.padEnd(9)} ${e.name}${e.folder ? `  (${e.folder || '.'})` : ''}${e.message ? `  - ${e.message}` : ''}${e.slidesSplit ? `  (${e.slidesSplit} slide${e.slidesSplit === 1 ? '' : 's'} split)` : ''}`);
    lines.push('');
  };
  section('Themes', report.themes, false);
  section('Decks', report.decks, false);
  section('Pins from git', report.pins, true);
  const c = (group: ImportEntry[], s: ImportStatus) => group.filter((e) => e.status === s).length;
  const rows: [string, ImportEntry[]][] = [['decks', report.decks], ['themes', report.themes], ['pins', report.pins]];
  lines.push(`${''.padEnd(8)}${['new', 'updated', 'unchanged', 'skipped', 'errors'].map((h) => h.padStart(10)).join('')}`);
  for (const [label, g] of rows) {
    if (label === 'pins' && g.length === 0) continue;
    lines.push(`${label.padEnd(8)}${(['new', 'updated', 'unchanged', 'skipped', 'error'] as ImportStatus[]).map((s) => String(c(g, s)).padStart(10)).join('')}`);
  }
  if (report.slidesSplit > 0) lines.push('', `${report.slidesSplit} slide${report.slidesSplit === 1 ? '' : 's'} split into one exercise each.`);
  if (opts.dryRun) lines.push('', 'Dry run: nothing was written (render errors are only detected on a real import).');
  return lines.join('\n');
}
