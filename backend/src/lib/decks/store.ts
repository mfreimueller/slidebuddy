import { createHash } from 'node:crypto';
import { getDb } from '../../db/connection.js';
import { raw as rawSql, type SQLInstance, type TransactionSQL } from '../../db/sql.js';
import { AppError } from '../../errors.js';
import { SLUG_PATTERN, assetContentType, type DeckAsset } from './assets.js';
import { DeckError, parseDeck, type RenderedDeck } from './parse.js';

// The deck store: decks, their assets, immutable snapshots and the Marp themes live in the database
// (docs/spec-deck-editor.md §2/§3). Listing reads summary columns only. Rendering goes through the pure
// parseDeck and is cached per (slug, revision, themes); snapshots are immutable, so theirs is cached
// per id. A deck that stops parsing keeps serving its last good version.

export const MAX_ASSET_BYTES = 8 * 1024 * 1024;
const MAX_MARKDOWN_BYTES = 1024 * 1024;

export type DeckSource = 'import' | 'app';

export interface DeckSummary {
  slug: string;
  /** Display folder of the deck, e.g. `POS/3xHIF/06_TDD_FIRST` (same as `folder`). */
  path: string;
  folder: string;
  title: string;
  slideCount: number;
  exerciseSlideCount: number;
  /** Changes with every save. */
  version: string;
  revision: number;
  /** Set when the last save does not render; the other fields then describe the last good state. */
  error?: string;
  updatedAt: string;
  /** Display name of the teacher who saved last; null for an import. */
  updatedBy: string | null;
  source: DeckSource;
}

export interface DeckListing {
  decks: DeckSummary[];
  /** When the listing was read. */
  syncedAt: string;
}

export interface DeckAssetInput {
  /** Path relative to the deck, as used in the markdown (`img/a.png`). */
  path: string;
  bytes: Buffer;
  /** Defaults to the type of the file extension; must match it when given. */
  contentType?: string;
}

export interface UpsertDeckInput {
  slug: string;
  folder: string;
  markdown: string;
  /** The complete asset set of the deck: assets not listed here are removed. */
  assets: DeckAssetInput[];
  source: DeckSource;
  /** Teacher who saves; null for imports. */
  updatedBy?: number | null;
}

export interface UpsertDeckResult {
  id: number;
  slug: string;
  revision: number;
  created: boolean;
  /** False when markdown, folder and assets were identical: nothing was written. */
  changed: boolean;
  /** Set when the markdown does not render (it is stored anyway). */
  error?: string;
}

interface DeckRow {
  id: number;
  slug: string;
  folder: string;
  title: string;
  markdown: string;
  revision: number;
  slideCount: number;
  exerciseSlideCount: number;
  parseError: string | null;
  updatedAt: Date;
  updatedBy: string | null;
  source: DeckSource;
}

const sha256 = (...parts: (string | Buffer)[]) => {
  const h = createHash('sha256');
  for (const p of parts) h.update(p).update('\0');
  return h.digest('hex');
};

const SUMMARY_SQL = `
  SELECT d.id, d.slug, d.folder, d.title, d.markdown, d.revision, d.slide_count AS slideCount,
         d.exercise_slide_count AS exerciseSlideCount, d.parse_error AS parseError,
         d.updated_at AS updatedAt, t.display_name AS updatedBy, d.source
  FROM decks d LEFT JOIN teachers t ON t.id = d.updated_by
`;
// The summary never needs the markdown; list() selects this one.
const LIST_SQL = SUMMARY_SQL.replace('d.markdown, ', "'' AS markdown, ");

function toSummary(r: DeckRow): DeckSummary {
  return {
    slug: r.slug,
    path: r.folder,
    folder: r.folder,
    title: r.title,
    slideCount: Number(r.slideCount),
    exerciseSlideCount: Number(r.exerciseSlideCount),
    version: String(r.revision),
    revision: Number(r.revision),
    ...(r.parseError ? { error: r.parseError } : {}),
    updatedAt: new Date(r.updatedAt).toISOString(),
    updatedBy: r.updatedBy,
    source: r.source,
  };
}

/** Message shown to the teacher for a deck that does not render. */
export function deckErrorMessage(err: unknown): string {
  if (err instanceof DeckError) return err.slide ? `Slide ${err.slide}: ${err.message}` : err.message;
  return `Could not render deck: ${(err as Error).message}`;
}

/** sha256 over markdown and the asset map: what an import compares against `decks.imported_hash`. */
export function deckContentHash(markdown: string, assets: Record<string, string>): string {
  return sha256(markdown, canonicalAssets(assets));
}

const canonicalAssets = (assets: Record<string, string>) =>
  JSON.stringify(Object.keys(assets).sort().map((k) => [k, assets[k]]));

interface Themes {
  /** Names with the hash of each CSS: a cheap way to see whether anything changed. */
  stamp: string;
  css: string[];
}

export class DeckStore {
  private lastDb: SQLInstance | null = null;
  private themes: Themes | null = null;
  /** `${slug}@${revision}@${themes stamp}` -> rendered current deck. */
  private current = new Map<string, RenderedDeck>();
  /** Last version of each slug that rendered. */
  private good = new Map<string, RenderedDeck>();
  private snapshots = new Map<number, RenderedDeck>();

  constructor(private readonly getDatabase: () => SQLInstance = getDb) {}

  /** The database in use; caches are dropped when it is swapped (tests). */
  private db(): SQLInstance {
    const db = this.getDatabase();
    if (db !== this.lastDb) {
      this.lastDb = db;
      this.clearCaches();
    }
    return db;
  }

  private clearCaches(): void {
    this.themes = null;
    this.current.clear();
    this.good.clear();
    this.snapshots.clear();
  }

  // ---- Read ----

  /** Every deck that is not deleted, from the summary columns only: nothing is parsed. */
  async list(): Promise<DeckListing> {
    const rows = await this.db()<DeckRow[]>`${rawSql(LIST_SQL)} WHERE d.deleted_at IS NULL ORDER BY d.slug`;
    return { decks: rows.map(toSummary), syncedAt: new Date().toISOString() };
  }

  /** One deck's summary (no parsing); null when unknown or deleted. */
  async getSummary(slug: string): Promise<DeckSummary | null> {
    if (!SLUG_PATTERN.test(slug)) return null;
    const rows = await this.db()<DeckRow[]>`${rawSql(LIST_SQL)} WHERE d.slug = ${slug} AND d.deleted_at IS NULL`;
    return rows[0] ? toSummary(rows[0]) : null;
  }

  /**
   * The deck at its current revision, rendered. If that revision does not render, the last version
   * that did (in memory, else the newest snapshot that still renders); null for an unknown slug or
   * a deck that never rendered.
   */
  async getDeck(slug: string): Promise<RenderedDeck | null> {
    if (!SLUG_PATTERN.test(slug)) return null;
    const db = this.db();
    const rows = await db<DeckRow[]>`${rawSql(SUMMARY_SQL)} WHERE d.slug = ${slug} AND d.deleted_at IS NULL`;
    const row = rows[0];
    if (!row) return null;
    const themes = await this.loadThemes(db);
    const key = `${slug}@${row.revision}@${themes.stamp}`;
    const hit = this.current.get(key);
    if (hit) return hit;
    try {
      const deck = this.render(slug, row.markdown, `/api/decks/${slug}/assets`, sha256(slug, String(row.revision), themes.stamp).slice(0, 16), themes);
      this.current.set(key, deck);
      this.good.set(slug, deck);
      return deck;
    } catch {
      return this.good.get(slug) ?? (await this.latestRenderableSnapshot(db, row.id, slug));
    }
  }

  /** A snapshot rendered; immutable, so cached for good. Null for an unknown id or one that does not render. */
  async getSnapshot(id: number): Promise<RenderedDeck | null> {
    if (!Number.isInteger(id) || id < 1) return null;
    const db = this.db();
    const hit = this.snapshots.get(id);
    if (hit) return hit;
    const rows = await db<{ slug: string; hash: string; markdown: string }[]>`
      SELECT d.slug, s.hash, s.markdown FROM deck_snapshots s JOIN decks d ON d.id = s.deck_id WHERE s.id = ${id}
    `;
    const row = rows[0];
    if (!row) return null;
    const themes = await this.loadThemes(db);
    try {
      const deck = this.render(row.slug, row.markdown, `/api/decks/${row.slug}/s/${id}/assets`, sha256('snapshot', row.hash, themes.stamp).slice(0, 16), themes);
      this.snapshots.set(id, deck);
      return deck;
    } catch {
      return null;
    }
  }

  /** A file of the deck's current asset set; null when it is not servable. */
  async readAsset(slug: string, rel: string): Promise<DeckAsset | null> {
    const contentType = assetContentType(rel);
    if (!contentType || !SLUG_PATTERN.test(slug)) return null;
    const rows = await this.db()<{ bytes: Buffer; sha256: string }[]>`
      SELECT b.bytes, b.sha256 FROM decks d
      JOIN deck_assets a ON a.deck_id = d.id AND a.path = ${rel}
      JOIN deck_blobs b ON b.sha256 = a.sha256
      WHERE d.slug = ${slug} AND d.deleted_at IS NULL
    `;
    return rows[0] ? { body: Buffer.from(rows[0].bytes), contentType, sha256: rows[0].sha256 } : null;
  }

  /** A file as it was in the snapshot. With `slug` the snapshot must belong to that deck. */
  async readSnapshotAsset(snapshotId: number, rel: string, slug?: string): Promise<DeckAsset | null> {
    const contentType = assetContentType(rel);
    if (!contentType || !Number.isInteger(snapshotId) || snapshotId < 1) return null;
    if (slug !== undefined && !SLUG_PATTERN.test(slug)) return null;
    const db = this.db();
    const snaps = await db<{ slug: string; assets: unknown }[]>`
      SELECT d.slug, s.assets FROM deck_snapshots s JOIN decks d ON d.id = s.deck_id WHERE s.id = ${snapshotId}
    `;
    const snap = snaps[0];
    if (!snap || (slug !== undefined && snap.slug !== slug)) return null;
    const assets = (typeof snap.assets === 'string' ? JSON.parse(snap.assets) : snap.assets) as Record<string, string>;
    const hash = Object.hasOwn(assets, rel) ? assets[rel] : undefined;
    if (!hash) return null;
    const blobs = await db<{ bytes: Buffer }[]>`SELECT bytes FROM deck_blobs WHERE sha256 = ${hash}`;
    return blobs[0] ? { body: Buffer.from(blobs[0].bytes), contentType, sha256: hash } : null;
  }

  // ---- Snapshots ----

  /**
   * The snapshot of the deck's current content, created on first use and reused while markdown,
   * assets and themes stay the same (deduplicated by hash). A deck whose current revision does not
   * render is snapshotted at its newest earlier snapshot instead. Throws 404 DECK_NOT_FOUND for an
   * unknown deck and 409 DECK_INVALID when nothing renderable exists.
   */
  async snapshot(slug: string): Promise<number> {
    const db = this.db();
    const rows = SLUG_PATTERN.test(slug)
      ? await db<{ id: number; markdown: string; revision: number; parseError: string | null }[]>`
          SELECT id, markdown, revision, parse_error AS parseError FROM decks WHERE slug = ${slug} AND deleted_at IS NULL
        `
      : [];
    const deck = rows[0];
    if (!deck) throw new AppError(404, 'DECK_NOT_FOUND', 'No such deck.');
    if (deck.parseError) {
      const last = await db<{ id: number }[]>`SELECT id FROM deck_snapshots WHERE deck_id = ${deck.id} ORDER BY id DESC LIMIT 1`;
      if (last[0]) return Number(last[0].id);
      throw new AppError(409, 'DECK_INVALID', `This deck does not render: ${deck.parseError}`);
    }
    const themes = await this.loadThemes(db);
    const assetRows = await db<{ path: string; sha256: string }[]>`SELECT path, sha256 FROM deck_assets WHERE deck_id = ${deck.id}`;
    const assets: Record<string, string> = {};
    for (const a of assetRows) assets[a.path] = a.sha256;
    const hash = sha256(deck.markdown, canonicalAssets(assets), themes.stamp);

    const find = async () =>
      (await db<{ id: number }[]>`SELECT id FROM deck_snapshots WHERE deck_id = ${deck.id} AND hash = ${hash}`)[0]?.id;
    const existing = await find();
    if (existing) return Number(existing);
    try {
      const res = await db`
        INSERT INTO deck_snapshots (deck_id, revision, hash, markdown, assets, created_at)
        VALUES (${deck.id}, ${deck.revision}, ${hash}, ${deck.markdown}, ${JSON.stringify(assets)}, ${new Date()})
      `;
      return res.lastInsertRowid;
    } catch (err) {
      if ((err as { code?: string }).code !== 'ER_DUP_ENTRY') throw err;
      return Number((await find())!);
    }
  }

  // ---- Write (imports, tests and the editing API) ----

  /**
   * Creates the deck or saves a new revision of it. Markdown that does not render is stored anyway
   * (autosave must never lose typing); the error is recorded and returned. Identical content writes
   * nothing. Revives a soft-deleted slug.
   */
  async upsertDeckFromFiles(input: UpsertDeckInput): Promise<UpsertDeckResult> {
    const { slug, folder, markdown, source } = input;
    if (!SLUG_PATTERN.test(slug) || slug.length > 80) throw new AppError(400, 'VALIDATION', 'slug: a-z, 0-9 and - only (max 80 characters).');
    if (folder.length > 255) throw new AppError(400, 'VALIDATION', 'folder: too long (max 255 characters).');
    if (Buffer.byteLength(markdown) > MAX_MARKDOWN_BYTES) throw new AppError(400, 'VALIDATION', 'markdown: larger than 1 MB.');
    const files = new Map<string, DeckAssetInput & { sha: string; contentType: string }>();
    for (const a of input.assets) {
      const type = assetContentType(a.path);
      if (!type || a.path.length > 255) throw new AppError(400, 'VALIDATION', `assets: ${a.path} is not a servable asset path.`);
      if (a.contentType !== undefined && a.contentType !== type) throw new AppError(400, 'VALIDATION', `assets: ${a.path} must be ${type}.`);
      if (a.bytes.length > MAX_ASSET_BYTES) throw new AppError(400, 'VALIDATION', `assets: ${a.path} is larger than 8 MB.`);
      files.set(a.path, { ...a, contentType: type, sha: sha256(a.bytes) });
    }
    const assetMap: Record<string, string> = {};
    for (const [p, f] of files) assetMap[p] = f.sha;

    const db = this.db();
    const themes = await this.loadThemes(db);
    let rendered: RenderedDeck | null = null;
    let error: string | null = null;
    try {
      rendered = this.render(slug, markdown, `/api/decks/${slug}/assets`, 'x', themes);
    } catch (err) {
      error = deckErrorMessage(err);
    }
    const now = new Date(Math.floor(Date.now() / 1000) * 1000);
    const importedHash = source === 'import' ? deckContentHash(markdown, assetMap) : null;
    const by = input.updatedBy ?? null;

    const result = await db.begin(async (tx): Promise<UpsertDeckResult> => {
      const rows = await tx<{ id: number; folder: string; markdown: string; revision: number; deletedAt: Date | null; title: string; slideCount: number; exerciseSlideCount: number }[]>`
        SELECT id, folder, markdown, revision, deleted_at AS deletedAt, title, slide_count AS slideCount, exercise_slide_count AS exerciseSlideCount
        FROM decks WHERE slug = ${slug} FOR UPDATE
      `;
      const prev = rows[0];
      // On an error the summary keeps describing the last good version.
      const title = rendered ? rendered.title : (prev?.title ?? slug);
      const slideCount = rendered ? rendered.slides.filter((s) => s.kind !== 'dashboard').length : Number(prev?.slideCount ?? 0);
      const exerciseSlideCount = rendered ? rendered.slides.filter((s) => s.kind === 'exercise').length : Number(prev?.exerciseSlideCount ?? 0);

      if (!prev) {
        const res = await tx`
          INSERT INTO decks (slug, folder, title, markdown, revision, slide_count, exercise_slide_count, parse_error,
                             created_at, created_by, updated_at, updated_by, source, imported_hash)
          VALUES (${slug}, ${folder}, ${title.slice(0, 200)}, ${markdown}, 1, ${slideCount}, ${exerciseSlideCount}, ${error},
                  ${now}, ${by}, ${now}, ${by}, ${source}, ${importedHash})
        `;
        const id = res.lastInsertRowid;
        await replaceAssets(tx, id, files, assetMap, now);
        return { id, slug, revision: 1, created: true, changed: true, ...(error ? { error } : {}) };
      }

      const current = await tx<{ path: string; sha256: string }[]>`SELECT path, sha256 FROM deck_assets WHERE deck_id = ${prev.id}`;
      const currentMap: Record<string, string> = {};
      for (const a of current) currentMap[a.path] = a.sha256;
      const same = prev.markdown === markdown && prev.folder === folder && prev.deletedAt === null && canonicalAssets(currentMap) === canonicalAssets(assetMap);
      if (same) return { id: prev.id, slug, revision: Number(prev.revision), created: false, changed: false, ...(error ? { error } : {}) };

      const revision = Number(prev.revision) + 1;
      await tx`
        UPDATE decks SET folder = ${folder}, title = ${title.slice(0, 200)}, markdown = ${markdown}, revision = ${revision},
               slide_count = ${slideCount}, exercise_slide_count = ${exerciseSlideCount}, parse_error = ${error},
               updated_at = ${now}, updated_by = ${by}, deleted_at = NULL, imported_hash = COALESCE(${importedHash}, imported_hash)
        WHERE id = ${prev.id}
      `;
      await replaceAssets(tx, prev.id, files, assetMap, now);
      return { id: prev.id, slug, revision, created: false, changed: true, ...(error ? { error } : {}) };
    });
    return result;
  }

  /** Adds or replaces a global Marp theme and re-renders everything on next use. */
  async upsertTheme(name: string, css: string): Promise<void> {
    if (name.length < 1 || name.length > 80) throw new AppError(400, 'VALIDATION', 'name: 1 to 80 characters.');
    const db = this.db();
    await db`
      INSERT INTO deck_themes (name, css, updated_at) VALUES (${name}, ${css}, ${new Date()})
      ON DUPLICATE KEY UPDATE css = VALUES(css), updated_at = VALUES(updated_at)
    `;
    this.themes = null;
  }

  // ---- internals ----

  private render(slug: string, markdown: string, assetBase: string, version: string, themes: Themes): RenderedDeck {
    return parseDeck({ slug, markdown, themes: themes.css, assetBase, version });
  }

  /** The themes, re-read only when their hash changed (one small query per call). */
  private async loadThemes(db: SQLInstance): Promise<Themes> {
    const stamps = await db<{ name: string; h: string }[]>`SELECT name, SHA2(css, 256) AS h FROM deck_themes ORDER BY name`;
    const stamp = sha256(...stamps.flatMap((s) => [s.name, s.h]));
    if (this.themes?.stamp === stamp) return this.themes;
    const rows = await db<{ css: string }[]>`SELECT css FROM deck_themes ORDER BY name`;
    this.themes = { stamp, css: rows.map((r) => r.css) };
    return this.themes;
  }

  private async latestRenderableSnapshot(db: SQLInstance, deckId: number, slug: string): Promise<RenderedDeck | null> {
    const ids = await db<{ id: number }[]>`SELECT id FROM deck_snapshots WHERE deck_id = ${deckId} ORDER BY id DESC LIMIT 5`;
    for (const { id } of ids) {
      const deck = await this.getSnapshot(Number(id));
      if (deck?.slug === slug) return deck;
    }
    return null;
  }
}

async function replaceAssets(
  tx: TransactionSQL,
  deckId: number,
  files: Map<string, DeckAssetInput & { sha: string; contentType: string }>,
  assetMap: Record<string, string>,
  now: Date
): Promise<void> {
  for (const f of files.values()) {
    await tx`INSERT IGNORE INTO deck_blobs (sha256, content_type, bytes, created_at) VALUES (${f.sha}, ${f.contentType}, ${f.bytes}, ${now})`;
  }
  await tx`DELETE FROM deck_assets WHERE deck_id = ${deckId}`;
  for (const [p, sha] of Object.entries(assetMap)) {
    await tx`INSERT INTO deck_assets (deck_id, path, sha256) VALUES (${deckId}, ${p}, ${sha})`;
  }
}

let store: DeckStore | null = null;

/** The server's deck store (on the application database). */
export function getDeckStore(): DeckStore {
  store ??= new DeckStore();
  return store;
}

/** The deck a presentation shows: its snapshot, or the current deck for one that started before snapshots existed. */
export async function presentationDeck(p: { deckSlug: string; deckSnapshotId: number | null }): Promise<RenderedDeck | null> {
  const s = getDeckStore();
  return p.deckSnapshotId ? s.getSnapshot(p.deckSnapshotId) : s.getDeck(p.deckSlug);
}
