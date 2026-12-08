import { getDb } from '../../db/connection.js';
import { raw as rawSql, type SQLInstance, type TransactionSQL } from '../../db/sql.js';
import { AppError } from '../../errors.js';
import { SLUG_PATTERN, assetContentType, type DeckAsset } from './assets.js';
import { canonicalAssets, sha256, snapshotHash, themesStamp } from './hash.js';
import { DeckError, parseDeck, type RenderedDeck } from './parse.js';
import type { DeckAccess } from '../deck_access.js';
import { addOwner } from './members.js';
import { publicDeckUrl } from './public.js';
import { renderSlidePreview, type SlidePreview } from './preview.js';

// The deck store: decks, their assets, immutable snapshots and the Marp themes live in the database
// (docs/spec-deck-editor.md §2/§3). Listing reads summary columns only. Rendering goes through the pure
// parseDeck and is cached per (slug, revision, themes); snapshots are immutable, so theirs is cached
// per id. A deck that stops parsing keeps serving its last good version.

export const MAX_ASSET_BYTES = 15 * 1024 * 1024; // MEDIUMBLOB holds 16 MB
const MAX_MARKDOWN_BYTES = 1024 * 1024;

export type DeckSource = 'import' | 'app';
/** Who wrote a deck's content: a teacher in the app (or an import) or a teacher's agent (docs/spec-agent-access.md). */
export type DeckVia = 'teacher' | 'agent';
/** Versions kept per deck. */
const MAX_VERSIONS = 50;

/** A deck as the store knows it; the routes add the caller's `access` (DeckSummary). */
export interface DeckRecord {
  slug: string;
  /** Display folder of the deck, e.g. `POS/3xHIF` (the parent path of the deck folder) (same as `folder`). */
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
  updatedVia: DeckVia;
  source: DeckSource;
  /** Courses of non-archived school years that have the deck assigned (filled by `list` and the route). */
  courses: number;
  /** Display name of the owner; null for a deck without one (low-level import without `ownerId`). */
  owner: string | null;
  /** Reachable by link without signing in (docs/spec-ownership-public-auth.md §4). */
  public: boolean;
  /** The link while the deck is public. */
  publicUrl: string | null;
}

/** What the teacher API returns: the deck plus what the caller may do with it. */
export interface DeckSummary extends DeckRecord {
  access: DeckAccess;
}

export interface DeckListing {
  decks: DeckRecord[];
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
  /** Owner of a deck this call creates (ignored when the deck exists). Imports pass it; without one the new deck has no owner. */
  ownerId?: number | null;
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
  goodMarkdown: string | null;
  goodRevision: number | null;
  updatedAt: Date;
  updatedBy: string | null;
  updatedVia: DeckVia;
  source: DeckSource;
  owner: string | null;
  publicId: string | null;
  publicSince: Date | null;
}

/** The row of a deck as `keepVersion` needs it (FOR UPDATE reads select these columns). */
interface StoredState {
  id: number;
  revision: number;
  title: string;
  markdown: string;
  slideCount: number;
  exerciseSlideCount: number;
  parseError: string | null;
  updatedAt: Date;
  updatedById: number | null;
  updatedVia: DeckVia;
}

export interface DeckVersionInfo {
  id: number;
  revision: number;
  title: string;
  slideCount: number;
  savedAt: string;
  /** Display name of the teacher who wrote this content; null for an import. */
  savedBy: string | null;
  savedVia: DeckVia;
}

interface VersionRow {
  id: number;
  revision: number;
  title: string;
  markdown: string;
  slideCount: number;
  savedAt: Date;
  savedBy: string | null;
  savedVia: DeckVia;
}

const VERSION_SQL = `
  SELECT v.id, v.revision, v.title, v.markdown, v.slide_count AS slideCount, v.saved_at AS savedAt, t.display_name AS savedBy, v.saved_via AS savedVia
  FROM deck_versions v LEFT JOIN teachers t ON t.id = v.saved_by
`;

// The list never needs the markdown.
const VERSION_LIST_SQL = VERSION_SQL.replace('v.markdown, ', "'' AS markdown, ");

function toVersionInfo(r: VersionRow): DeckVersionInfo {
  return { id: Number(r.id), revision: Number(r.revision), title: r.title, slideCount: Number(r.slideCount), savedAt: new Date(r.savedAt).toISOString(), savedBy: r.savedBy, savedVia: r.savedVia };
}

const SUMMARY_SQL = `
  SELECT d.id, d.slug, d.folder, d.title, d.markdown, d.revision, d.slide_count AS slideCount,
         d.exercise_slide_count AS exerciseSlideCount, d.parse_error AS parseError,
         d.good_markdown AS goodMarkdown, d.good_revision AS goodRevision,
         d.updated_at AS updatedAt, t.display_name AS updatedBy, d.updated_via AS updatedVia, d.source, ot.display_name AS owner,
         d.public_id AS publicId, d.public_since AS publicSince
  FROM decks d LEFT JOIN teachers t ON t.id = d.updated_by
  LEFT JOIN deck_members om ON om.deck_id = d.id AND om.role = 'owner' LEFT JOIN teachers ot ON ot.id = om.teacher_id
`;
// The summary never needs the markdown; list() selects this one.
const LIST_SQL = SUMMARY_SQL.replace('d.markdown, ', "'' AS markdown, ").replace('d.good_markdown AS goodMarkdown', 'NULL AS goodMarkdown');

function publicFields(r: { publicId: string | null; publicSince: Date | null }): { public: boolean; publicUrl: string | null } {
  const isPublic = r.publicSince !== null && r.publicId !== null;
  return { public: isPublic, publicUrl: isPublic ? publicDeckUrl(r.publicId!) : null };
}

function toSummary(r: DeckRow): DeckRecord {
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
    updatedVia: r.updatedVia,
    source: r.source,
    courses: 0,
    owner: r.owner,
    ...publicFields(r),
  };
}

/** Message shown to the teacher for a deck that does not render. */
export function deckErrorMessage(err: unknown): string {
  // Some messages already start with the slide ("Slide 3, exercise 1: ...").
  if (err instanceof DeckError) return err.slide && !err.message.startsWith('Slide ') ? `Slide ${err.slide}: ${err.message}` : err.message;
  return `Could not render deck: ${(err as Error).message}`;
}

/** sha256 over markdown and the asset map: what an import compares against `decks.imported_hash`. */
export function deckContentHash(markdown: string, assets: Record<string, string>): string {
  return sha256(markdown, canonicalAssets(assets));
}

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
  async list(isLiveCourse: (courseId: string) => boolean = () => true): Promise<DeckListing> {
    const rows = await this.db()<DeckRow[]>`${rawSql(LIST_SQL)} WHERE d.deleted_at IS NULL ORDER BY d.slug`;
    const counts = await this.liveCourseCounts(isLiveCourse);
    return { decks: rows.map((r) => ({ ...toSummary(r), courses: counts.get(r.slug) ?? 0 })), syncedAt: new Date().toISOString() };
  }

  /** One deck's summary (no parsing); null when unknown or deleted. */
  async getSummary(slug: string): Promise<DeckRecord | null> {
    if (!SLUG_PATTERN.test(slug)) return null;
    const rows = await this.db()<DeckRow[]>`${rawSql(LIST_SQL)} WHERE d.slug = ${slug} AND d.deleted_at IS NULL`;
    return rows[0] ? toSummary(rows[0]) : null;
  }

  /**
   * The deck at its current revision, rendered. If that revision does not render, the last version
   * that did (persisted as `good_markdown`; else in memory, else the newest snapshot that still
   * renders); null for an unknown slug or a deck that never rendered.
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
      // A revision whose save was rejected stays rejected here (e.g. two exercises on a slide), so review and
      // `snapshot()` serve the same last good version; untouched legacy decks have no error and stay lenient.
      const deck = this.render(slug, row.markdown, `/api/decks/${slug}/assets`, sha256(slug, String(row.revision), themes.stamp).slice(0, 16), themes, row.parseError !== null);
      this.current.set(key, deck);
      this.good.set(slug, deck);
      return deck;
    } catch {
      // The current revision does not render: serve the persisted last good version.
      if (row.goodMarkdown !== null && row.goodRevision !== null) {
        const goodKey = `${slug}@good${row.goodRevision}@${themes.stamp}`;
        const goodHit = this.current.get(goodKey);
        if (goodHit) return goodHit;
        try {
          const deck = this.render(slug, row.goodMarkdown, `/api/decks/${slug}/assets`, sha256(slug, 'good', String(row.goodRevision), themes.stamp).slice(0, 16), themes);
          this.current.set(goodKey, deck);
          return deck;
        } catch {
          // The good version no longer renders either (themes changed): fall through.
        }
      }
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
   * render is snapshotted at its last good version (`good_markdown`) instead. Throws 404 DECK_NOT_FOUND for an
   * unknown deck and 409 DECK_INVALID when nothing renderable exists.
   */
  async snapshot(slug: string): Promise<number> {
    const db = this.db();
    const rows = SLUG_PATTERN.test(slug)
      ? await db<{ id: number; markdown: string; revision: number; parseError: string | null; goodMarkdown: string | null; goodRevision: number | null }[]>`
          SELECT id, markdown, revision, parse_error AS parseError, good_markdown AS goodMarkdown, good_revision AS goodRevision
          FROM decks WHERE slug = ${slug} AND deleted_at IS NULL
        `
      : [];
    const deck = rows[0];
    if (!deck) throw new AppError(404, 'DECK_NOT_FOUND', 'No such deck.');
    if (deck.parseError) {
      // Snapshot the last version that rendered, if there is one.
      if (deck.goodMarkdown === null || deck.goodRevision === null) {
        const last = await db<{ id: number }[]>`SELECT id FROM deck_snapshots WHERE deck_id = ${deck.id} ORDER BY id DESC LIMIT 1`;
        if (last[0]) return Number(last[0].id);
        throw new AppError(409, 'DECK_INVALID', `This deck does not render: ${deck.parseError}`);
      }
      deck.markdown = deck.goodMarkdown;
      deck.revision = Number(deck.goodRevision);
    }
    const themes = await this.loadThemes(db);
    const assetRows = await db<{ path: string; sha256: string }[]>`SELECT path, sha256 FROM deck_assets WHERE deck_id = ${deck.id}`;
    const assets: Record<string, string> = {};
    for (const a of assetRows) assets[a.path] = a.sha256;
    const hash = snapshotHash(deck.markdown, assets, themes.stamp);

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
      if (a.bytes.length > MAX_ASSET_BYTES) throw new AppError(400, 'VALIDATION', `assets: ${a.path} is larger than 15 MB.`);
      files.set(a.path, { ...a, contentType: type, sha: sha256(a.bytes) });
    }
    const assetMap: Record<string, string> = {};
    for (const [p, f] of files) assetMap[p] = f.sha;

    const db = this.db();
    const themes = await this.loadThemes(db);
    let rendered: RenderedDeck | null = null;
    let error: string | null = null;
    try {
      rendered = this.render(slug, markdown, `/api/decks/${slug}/assets`, 'x', themes, true);
    } catch (err) {
      error = deckErrorMessage(err);
    }
    const now = new Date(Math.floor(Date.now() / 1000) * 1000);
    const importedHash = source === 'import' ? deckContentHash(markdown, assetMap) : null;
    const by = input.updatedBy ?? null;

    const result = await db.begin(async (tx): Promise<UpsertDeckResult> => {
      const rows = await tx<(StoredState & { folder: string; deletedAt: Date | null })[]>`
        SELECT id, folder, markdown, revision, deleted_at AS deletedAt, title, slide_count AS slideCount, exercise_slide_count AS exerciseSlideCount,
               parse_error AS parseError, updated_at AS updatedAt, updated_by AS updatedById, updated_via AS updatedVia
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
                             good_markdown, good_revision, created_at, created_by, updated_at, updated_by, source, imported_hash)
          VALUES (${slug}, ${folder}, ${title.slice(0, 200)}, ${markdown}, 1, ${slideCount}, ${exerciseSlideCount}, ${error},
                  ${rendered ? markdown : null}, ${rendered ? 1 : null}, ${now}, ${by}, ${now}, ${by}, ${source}, ${importedHash})
        `;
        const id = res.lastInsertRowid;
        if (input.ownerId != null) await addOwner(tx, id, input.ownerId);
        await replaceAssets(tx, id, files, assetMap, now);
        return { id, slug, revision: 1, created: true, changed: true, ...(error ? { error } : {}) };
      }

      const current = await tx<{ path: string; sha256: string }[]>`SELECT path, sha256 FROM deck_assets WHERE deck_id = ${prev.id}`;
      const currentMap: Record<string, string> = {};
      for (const a of current) currentMap[a.path] = a.sha256;
      const same = prev.markdown === markdown && prev.folder === folder && prev.deletedAt === null && canonicalAssets(currentMap) === canonicalAssets(assetMap);
      if (same) return { id: prev.id, slug, revision: Number(prev.revision), created: false, changed: false, ...(error ? { error } : {}) };

      const revision = Number(prev.revision) + 1;
      await this.keepVersion(tx, prev, 'teacher', false, now);
      await tx`
        UPDATE decks SET folder = ${folder}, title = ${title.slice(0, 200)}, markdown = ${markdown}, revision = ${revision},
               slide_count = ${slideCount}, exercise_slide_count = ${exerciseSlideCount}, parse_error = ${error},
               good_markdown = IF(${rendered !== null}, ${markdown}, good_markdown), good_revision = IF(${rendered !== null}, ${revision}, good_revision),
               updated_at = ${now}, updated_by = ${by}, updated_via = 'teacher', deleted_at = NULL, imported_hash = COALESCE(${importedHash}, imported_hash)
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

  // ---- BEGIN import tool additions (snapshots from files) ----

  /**
   * Stores the given content as a snapshot of the (existing) deck, deduplicated by hash like
   * `snapshot()`; used by the import tool to turn a git revision into a pinned snapshot. Throws 404
   * DECK_NOT_FOUND for an unknown deck. The content is stored even when it does not render.
   */
  async createSnapshotFromFiles(slug: string, markdown: string, assets: DeckAssetInput[]): Promise<number> {
    if (Buffer.byteLength(markdown) > MAX_MARKDOWN_BYTES) throw new AppError(400, 'VALIDATION', 'markdown: larger than 1 MB.');
    const db = this.db();
    const decks = SLUG_PATTERN.test(slug) ? await db<{ id: number; revision: number }[]>`SELECT id, revision FROM decks WHERE slug = ${slug}` : [];
    const deck = decks[0];
    if (!deck) throw new AppError(404, 'DECK_NOT_FOUND', 'No such deck.');
    const blobs = new Map<string, { bytes: Buffer; contentType: string }>();
    const assetMap: Record<string, string> = {};
    for (const a of assets) {
      const type = assetContentType(a.path);
      if (!type || a.path.length > 255) throw new AppError(400, 'VALIDATION', `assets: ${a.path} is not a servable asset path.`);
      if (a.bytes.length > MAX_ASSET_BYTES) throw new AppError(400, 'VALIDATION', `assets: ${a.path} is larger than 15 MB.`);
      const sha = sha256(a.bytes);
      blobs.set(sha, { bytes: a.bytes, contentType: type });
      assetMap[a.path] = sha;
    }
    const themes = await this.loadThemes(db);
    const hash = snapshotHash(markdown, assetMap, themes.stamp);
    const find = async () => (await db<{ id: number }[]>`SELECT id FROM deck_snapshots WHERE deck_id = ${deck.id} AND hash = ${hash}`)[0]?.id;
    const existing = await find();
    if (existing) return Number(existing);
    const now = new Date();
    try {
      return await db.begin(async (tx) => {
        for (const [sha, b] of blobs) {
          await tx`INSERT IGNORE INTO deck_blobs (sha256, content_type, bytes, created_at) VALUES (${sha}, ${b.contentType}, ${b.bytes}, ${now})`;
        }
        const res = await tx`
          INSERT INTO deck_snapshots (deck_id, revision, hash, markdown, assets, created_at)
          VALUES (${deck.id}, ${deck.revision}, ${hash}, ${markdown}, ${JSON.stringify(assetMap)}, ${now})
        `;
        return res.lastInsertRowid;
      });
    } catch (err) {
      if ((err as { code?: string }).code !== 'ER_DUP_ENTRY') throw err;
      return Number((await find())!);
    }
  }

  // ---- END import tool additions ----

  // ==== Editing (teacher API, docs/spec-deck-editor.md §4) ====

  /** The deck source for the editor; null for an unknown or deleted slug. */
  async getSource(slug: string): Promise<DeckSourceInfo | null> {
    if (!SLUG_PATTERN.test(slug)) return null;
    const db = this.db();
    const rows = await db<DeckRow[]>`${rawSql(SUMMARY_SQL)} WHERE d.slug = ${slug} AND d.deleted_at IS NULL`;
    const row = rows[0];
    if (!row) return null;
    const assets = await db<{ path: string; contentType: string; size: number }[]>`
      SELECT a.path, b.content_type AS contentType, LENGTH(b.bytes) AS size
      FROM deck_assets a JOIN deck_blobs b ON b.sha256 = a.sha256 WHERE a.deck_id = ${row.id} ORDER BY a.path
    `;
    return {
      slug: row.slug,
      folder: row.folder,
      title: row.title,
      markdown: row.markdown,
      revision: Number(row.revision),
      assets: assets.map((a) => ({ path: a.path, contentType: a.contentType, size: Number(a.size) })),
      updatedAt: new Date(row.updatedAt).toISOString(),
      updatedBy: row.updatedBy,
      updatedVia: row.updatedVia,
      ...(row.parseError ? { error: { message: row.parseError, slide: null } } : {}),
      ...publicFields(row),
    };
  }

  /**
   * Saves the editor's markdown on top of `revision`. A different current revision is a 409
   * REVISION_CONFLICT. Markdown that does not render is stored anyway (the error is returned and
   * kept in `parse_error`); identical markdown writes nothing. An agent's markdown that does not render is
   * a 422 DECK_INVALID (after the 404 and the 409 checks) and nothing is stored.
   */
  async saveSource(slug: string, markdown: string, revision: number, teacherId: number, via: DeckVia): Promise<SaveSourceResult> {
    if (Buffer.byteLength(markdown) > MAX_MARKDOWN_BYTES) throw new AppError(413, 'PAYLOAD_TOO_LARGE', 'The deck is larger than 1 MB.');
    const db = this.db();
    const themes = await this.loadThemes(db);
    const { rendered, error } = this.tryRender(slug, markdown, themes, true);
    const now = new Date(Math.floor(Date.now() / 1000) * 1000);
    return db.begin(async (tx): Promise<SaveSourceResult> => {
      const rows = await tx<(StoredState & { updatedByName: string | null })[]>`
        SELECT d.id, d.markdown, d.revision, d.title, d.slide_count AS slideCount, d.exercise_slide_count AS exerciseSlideCount,
               d.parse_error AS parseError, d.updated_at AS updatedAt, d.updated_by AS updatedById, d.updated_via AS updatedVia,
               t.display_name AS updatedByName
        FROM decks d LEFT JOIN teachers t ON t.id = d.updated_by
        WHERE d.slug = ${slug} AND d.deleted_at IS NULL FOR UPDATE
      `;
      const prev = rows[0];
      if (!prev) throw new AppError(404, 'DECK_NOT_FOUND', 'No such deck.');
      if (Number(prev.revision) !== revision) {
        throw new AppError(409, 'REVISION_CONFLICT', 'The deck was changed by someone else.', {
          revision: Number(prev.revision),
          updatedBy: prev.updatedByName,
          updatedAt: new Date(prev.updatedAt).toISOString(),
          updatedVia: prev.updatedVia,
        });
      }
      // An agent has its local file, so broken markdown is refused (also when it equals the stored one).
      if (via === 'agent' && error) {
        throw new AppError(422, 'DECK_INVALID', 'The deck does not render, nothing was saved.', { problem: { message: error.message, slide: error.slide } });
      }
      // On an error the summary keeps describing the last good version.
      const title = rendered ? rendered.title : prev.title;
      const slideCount = rendered ? rendered.slides.filter((s) => s.kind !== 'dashboard').length : Number(prev.slideCount);
      const exerciseSlideCount = rendered ? rendered.slides.filter((s) => s.kind === 'exercise').length : Number(prev.exerciseSlideCount);
      const result = (rev: number): SaveSourceResult => ({ revision: rev, title, slideCount, exerciseSlideCount, ...(error ? { error } : {}) });
      if (prev.markdown === markdown) {
        // Nothing to store, but keep parse_error in step (a theme may have changed since).
        await tx`
          UPDATE decks SET parse_error = ${error?.message ?? null},
                 good_markdown = IF(${rendered !== null}, ${markdown}, good_markdown), good_revision = IF(${rendered !== null}, ${revision}, good_revision)
          WHERE id = ${prev.id}
        `;
        return result(revision);
      }
      await this.keepVersion(tx, prev, via, false, now);
      await tx`
        UPDATE decks SET markdown = ${markdown}, revision = ${revision + 1}, title = ${title.slice(0, 200)},
               slide_count = ${slideCount}, exercise_slide_count = ${exerciseSlideCount}, parse_error = ${error?.message ?? null},
               good_markdown = IF(${rendered !== null}, ${markdown}, good_markdown), good_revision = IF(${rendered !== null}, ${revision + 1}, good_revision),
               updated_at = ${now}, updated_by = ${teacherId}, updated_via = ${via}
        WHERE id = ${prev.id}
      `;
      return result(revision + 1);
    });
  }

  // ---- History (docs/spec-agent-access.md §3) ----

  /** The versions of a deck, newest first; null for an unknown or deleted deck. */
  async listVersions(slug: string): Promise<DeckVersionInfo[] | null> {
    const deck = await this.liveDeckId(slug);
    if (deck === null) return null;
    const rows = await this.db()<VersionRow[]>`${rawSql(VERSION_LIST_SQL)} WHERE v.deck_id = ${deck} ORDER BY v.revision DESC`;
    return rows.map((r) => toVersionInfo(r));
  }

  /** One version with its markdown; null when the deck is unknown or deleted or the version belongs to another deck. */
  async getVersion(slug: string, versionId: number): Promise<(DeckVersionInfo & { markdown: string }) | null> {
    const deck = await this.liveDeckId(slug);
    if (deck === null || !Number.isInteger(versionId) || versionId < 1) return null;
    const rows = await this.db()<VersionRow[]>`${rawSql(VERSION_SQL)} WHERE v.deck_id = ${deck} AND v.id = ${versionId}`;
    return rows[0] ? { ...toVersionInfo(rows[0]), markdown: rows[0].markdown } : null;
  }

  /**
   * Makes a stored version the current content again, as a new revision on top of `revision` (so a restore can
   * be undone too). Images of the version that the deck no longer has are mapped again; existing paths stay as
   * they are. Markdown equal to the current one writes no revision (images are still re-mapped). 404 for an
   * unknown deck or version, 409 REVISION_CONFLICT for a stale revision.
   */
  async restoreVersion(slug: string, versionId: number, revision: number, teacherId: number): Promise<SaveSourceResult> {
    const db = this.db();
    const themes = await this.loadThemes(db);
    const now = new Date(Math.floor(Date.now() / 1000) * 1000);
    return db.begin(async (tx): Promise<SaveSourceResult> => {
      const rows = SLUG_PATTERN.test(slug)
        ? await tx<(StoredState & { updatedByName: string | null })[]>`
            SELECT d.id, d.markdown, d.revision, d.title, d.slide_count AS slideCount, d.exercise_slide_count AS exerciseSlideCount,
                   d.parse_error AS parseError, d.updated_at AS updatedAt, d.updated_by AS updatedById, d.updated_via AS updatedVia,
                   t.display_name AS updatedByName
            FROM decks d LEFT JOIN teachers t ON t.id = d.updated_by
            WHERE d.slug = ${slug} AND d.deleted_at IS NULL FOR UPDATE
          `
        : [];
      const prev = rows[0];
      if (!prev) throw new AppError(404, 'DECK_NOT_FOUND', 'No such deck.');
      const versions = Number.isInteger(versionId) && versionId > 0
        ? await tx<{ markdown: string; assets: unknown; parseError: string | null }[]>`
            SELECT markdown, assets, parse_error AS parseError FROM deck_versions WHERE id = ${versionId} AND deck_id = ${prev.id}
          `
        : [];
      const version = versions[0];
      if (!version) throw new AppError(404, 'VERSION_NOT_FOUND', 'No such version.');
      if (Number(prev.revision) !== revision) {
        throw new AppError(409, 'REVISION_CONFLICT', 'The deck was changed by someone else.', {
          revision: Number(prev.revision),
          updatedBy: prev.updatedByName,
          updatedAt: new Date(prev.updatedAt).toISOString(),
          updatedVia: prev.updatedVia,
        });
      }
      const markdown = version.markdown;
      // Restoring is not an edit: a version that was stored rejected stays rejected, a legacy one stays valid.
      const { rendered, error } = this.tryRender(slug, markdown, themes, version.parseError !== null);
      const title = rendered ? rendered.title : prev.title;
      const slideCount = rendered ? rendered.slides.filter((s) => s.kind !== 'dashboard').length : Number(prev.slideCount);
      const exerciseSlideCount = rendered ? rendered.slides.filter((s) => s.kind === 'exercise').length : Number(prev.exerciseSlideCount);
      const result = (rev: number): SaveSourceResult => ({ revision: rev, title, slideCount, exerciseSlideCount, ...(error ? { error } : {}) });
      const changed = prev.markdown !== markdown;
      if (changed) await this.keepVersion(tx, prev, 'teacher', true, now);
      // Missing images only: the blobs are never deleted, so the mapping can always be restored.
      const wanted = (typeof version.assets === 'string' ? JSON.parse(version.assets) : version.assets) as Record<string, string>;
      for (const [p, sha] of Object.entries(wanted)) {
        await tx`INSERT IGNORE INTO deck_assets (deck_id, path, sha256) VALUES (${prev.id}, ${p}, ${sha})`;
      }
      if (!changed) return result(revision);
      await tx`
        UPDATE decks SET markdown = ${markdown}, revision = ${revision + 1}, title = ${title.slice(0, 200)},
               slide_count = ${slideCount}, exercise_slide_count = ${exerciseSlideCount}, parse_error = ${error?.message ?? null},
               good_markdown = IF(${rendered !== null}, ${markdown}, good_markdown), good_revision = IF(${rendered !== null}, ${revision + 1}, good_revision),
               updated_at = ${now}, updated_by = ${teacherId}, updated_via = 'teacher'
        WHERE id = ${prev.id}
      `;
      return result(revision + 1);
    });
  }

  private async liveDeckId(slug: string): Promise<number | null> {
    if (!SLUG_PATTERN.test(slug)) return null;
    const rows = await this.db()<{ id: number }[]>`SELECT id FROM decks WHERE slug = ${slug} AND deleted_at IS NULL`;
    return rows[0] ? Number(rows[0].id) : null;
  }

  /**
   * Called inside the transaction that replaces a deck's markdown, with the deck row locked and not yet
   * changed: stores the OLD state as a version when the new write is by an agent, the old content was written by
   * an agent, or the write is a restore. Teacher saves over teacher content store nothing. A revision that is
   * already stored stays as it is. Only the newest MAX_VERSIONS are kept, plus the newest teacher-written one.
   */
  private async keepVersion(tx: TransactionSQL, old: StoredState, newVia: DeckVia, restore: boolean, now: Date): Promise<void> {
    if (newVia !== 'agent' && old.updatedVia !== 'agent' && !restore) return;
    const assets: Record<string, string> = {};
    for (const a of await tx<{ path: string; sha256: string }[]>`SELECT path, sha256 FROM deck_assets WHERE deck_id = ${old.id}`) assets[a.path] = a.sha256;
    await tx`
      INSERT INTO deck_versions (deck_id, revision, title, markdown, assets, slide_count, exercise_slide_count, parse_error, saved_at, saved_by, saved_via, created_at)
      VALUES (${old.id}, ${old.revision}, ${old.title}, ${old.markdown}, ${JSON.stringify(assets)}, ${Number(old.slideCount)}, ${Number(old.exerciseSlideCount)},
              ${old.parseError}, ${old.updatedAt}, ${old.updatedById}, ${old.updatedVia}, ${now})
      ON DUPLICATE KEY UPDATE id = id
    `;
    const cut = await tx<{ revision: number }[]>`SELECT revision FROM deck_versions WHERE deck_id = ${old.id} ORDER BY revision DESC LIMIT 1 OFFSET ${MAX_VERSIONS - 1}`;
    if (!cut[0]) return;
    // The newest teacher-written version always stays, however many agent versions came after it.
    const teacher = await tx<{ revision: number | null }[]>`SELECT MAX(revision) AS revision FROM deck_versions WHERE deck_id = ${old.id} AND saved_via = 'teacher'`;
    await tx`DELETE FROM deck_versions WHERE deck_id = ${old.id} AND revision < ${Number(cut[0].revision)} AND revision <> ${Number(teacher[0]?.revision ?? 0)}`;
  }

  /** Creates a deck from the template (title slide and one bullet slide) with a fresh, unique slug. */
  async createDeck(input: { title: string; folder: string; teacherId: number; via: DeckVia }): Promise<DeckRecord> {
    const markdown = deckTemplate(input.title);
    return this.insertNewDeck(slugFor(input.folder, input.title), input.folder, input.title, markdown, input.teacherId, input.via, null);
  }

  /** Copies the deck (markdown and asset mapping; blobs are shared) as "Kopie von …". Null for an unknown deck. */
  async duplicateDeck(slug: string, teacherId: number): Promise<DeckRecord | null> {
    if (!SLUG_PATTERN.test(slug)) return null;
    const db = this.db();
    const rows = await db<DeckRow[]>`${rawSql(SUMMARY_SQL)} WHERE d.slug = ${slug} AND d.deleted_at IS NULL`;
    const src = rows[0];
    if (!src) return null;
    const title = `${COPY_PREFIX}${src.title}`.slice(0, 200);
    return this.insertNewDeck(`${slug}-kopie`, src.folder, title, withTitle(src.markdown, title), teacherId, 'teacher', src.id, src.parseError !== null);
  }

  /** Renames and/or moves a deck. A new title is written into the front matter (a revision); the slug never changes. Null for an unknown deck. */
  async updateDeckMeta(slug: string, patch: { title?: string; folder?: string }, teacherId: number, via: DeckVia): Promise<DeckRecord | null> {
    if (!SLUG_PATTERN.test(slug)) return null;
    const db = this.db();
    const themes = await this.loadThemes(db);
    const now = new Date(Math.floor(Date.now() / 1000) * 1000);
    const found = await db.begin(async (tx) => {
      const rows = await tx<(StoredState & { folder: string })[]>`
        SELECT id, folder, title, markdown, revision, slide_count AS slideCount, exercise_slide_count AS exerciseSlideCount, parse_error AS parseError,
               updated_at AS updatedAt, updated_by AS updatedById, updated_via AS updatedVia
        FROM decks WHERE slug = ${slug} AND deleted_at IS NULL FOR UPDATE
      `;
      const prev = rows[0];
      if (!prev) return false;
      const folder = patch.folder ?? prev.folder;
      if (patch.title !== undefined && patch.title !== prev.title) {
        const markdown = withTitle(prev.markdown, patch.title);
        // Renaming is not an edit: a legacy deck stays valid, a rejected one stays rejected.
        const { rendered, error } = this.tryRender(slug, markdown, themes, prev.parseError !== null);
        await this.keepVersion(tx, prev, via, false, now);
        await tx`
          UPDATE decks SET folder = ${folder}, title = ${(rendered ? rendered.title : patch.title).slice(0, 200)}, markdown = ${markdown},
                 revision = ${Number(prev.revision) + 1}, parse_error = ${error?.message ?? null},
                 good_markdown = IF(${rendered !== null}, ${markdown}, good_markdown), good_revision = IF(${rendered !== null}, ${Number(prev.revision) + 1}, good_revision),
                 slide_count = IF(${rendered !== null}, ${rendered ? rendered.slides.filter((s) => s.kind !== 'dashboard').length : 0}, slide_count),
                 exercise_slide_count = IF(${rendered !== null}, ${rendered ? rendered.slides.filter((s) => s.kind === 'exercise').length : 0}, exercise_slide_count),
                 updated_at = ${now}, updated_by = ${teacherId}, updated_via = ${via}
          WHERE id = ${prev.id}
        `;
      } else if (folder !== prev.folder) {
        // No markdown changes, so updated_via stays: the content is still the agent's.
        await tx`UPDATE decks SET folder = ${folder}, updated_at = ${now}, updated_by = ${teacherId} WHERE id = ${prev.id}`;
      }
      return true;
    });
    return found ? this.getSummary(slug) : null;
  }

  /** Number of live courses (per `isLive`) per deck slug: one query over course_decks. */
  async liveCourseCounts(isLive: (courseId: string) => boolean): Promise<Map<string, number>> {
    const rows = await this.db()<{ slug: string; courseId: string }[]>`SELECT deck_slug AS slug, course_id AS courseId FROM course_decks`;
    const counts = new Map<string, number>();
    for (const r of rows) if (isLive(r.courseId)) counts.set(r.slug, (counts.get(r.slug) ?? 0) + 1);
    return counts;
  }

  /** Ids of the courses the deck is assigned to. */
  async courseIdsOf(slug: string): Promise<string[]> {
    const rows = await this.db()<{ courseId: string }[]>`SELECT course_id AS courseId FROM course_decks WHERE deck_slug = ${slug}`;
    return rows.map((r) => r.courseId);
  }

  /** Soft delete (the slug stays reserved, presentations and participation keep their deck). False for an unknown deck. */
  async softDeleteDeck(slug: string): Promise<boolean> {
    if (!SLUG_PATTERN.test(slug)) return false;
    const res = await this.db()`UPDATE decks SET deleted_at = ${new Date()} WHERE slug = ${slug} AND deleted_at IS NULL`;
    return res.affectedRows > 0;
  }

  /** Slugs of every deck that is not deleted. */
  async listSlugs(): Promise<string[]> {
    const rows = await this.db()<{ slug: string }[]>`SELECT slug FROM decks WHERE deleted_at IS NULL ORDER BY slug`;
    return rows.map((r) => r.slug);
  }

  /** A deck's source files (markdown and all assets) for download; null for an unknown or deleted deck. */
  async exportDeck(slug: string): Promise<DeckExport | null> {
    if (!SLUG_PATTERN.test(slug)) return null;
    const db = this.db();
    const rows = await db<{ id: number; folder: string; markdown: string }[]>`SELECT id, folder, markdown FROM decks WHERE slug = ${slug} AND deleted_at IS NULL`;
    const row = rows[0];
    if (!row) return null;
    const assets = await db<{ path: string; bytes: Buffer }[]>`
      SELECT a.path, b.bytes FROM deck_assets a JOIN deck_blobs b ON b.sha256 = a.sha256 WHERE a.deck_id = ${row.id} ORDER BY a.path
    `;
    return { slug, folder: row.folder, markdown: row.markdown, assets: assets.map((a) => ({ path: a.path, bytes: Buffer.from(a.bytes) })) };
  }

  /** The global Marp themes (name and CSS). */
  async exportThemes(): Promise<{ name: string; css: string }[]> {
    return this.db()<{ name: string; css: string }[]>`SELECT name, css FROM deck_themes ORDER BY name`;
  }

  /** Renders the whole markdown (front matter and directives apply) and returns authoring slide `slide` (1-based); null when there is no such slide. No writes. */
  async previewSlide(slug: string, markdown: string, slide: number): Promise<SlidePreview | null> {
    const themes = await this.loadThemes(this.db());
    return renderSlidePreview({ slug, markdown, themes: themes.css, assetBase: `/api/decks/${slug}/assets`, slide });
  }

  /**
   * Stores an uploaded image for the deck. The type is sniffed from the bytes (png, jpg, gif, webp, svg)
   * and must agree with the extension of `path`; without `path` the file goes to `images/<sanitised name>`
   * with the extension of the sniffed type. A taken path gets a `-2`, `-3`, ... suffix (nothing is overwritten).
   * Null for an unknown deck.
   */
  async addAsset(slug: string, input: { filename: string; path?: string; bytes: Buffer }): Promise<DeckAssetInfo | null> {
    if (!SLUG_PATTERN.test(slug)) return null;
    if (input.bytes.length === 0) throw new AppError(400, 'VALIDATION', 'file: empty.');
    if (input.bytes.length > MAX_ASSET_BYTES) throw new AppError(413, 'ASSET_TOO_LARGE', 'Images may be at most 15 MB.');
    const sniffed = sniffImage(input.bytes);
    if (!sniffed) throw new AppError(415, 'UNSUPPORTED_ASSET', 'Only png, jpg, gif, webp and svg images are allowed.');
    let wanted: string;
    if (input.path === undefined || input.path === '') {
      wanted = `images/${sanitiseFilename(input.filename, sniffed.ext)}`;
    } else {
      wanted = input.path.replace(/^\.\//, '');
      const type = assetContentType(wanted);
      if (!type || wanted.length > 255 || wanted.split('/').some((s) => s.length > 100)) {
        throw new AppError(400, 'VALIDATION', 'path: not a valid image path (no dot files, png jpg gif webp svg only).');
      }
      if (type !== sniffed.contentType) throw new AppError(400, 'ASSET_TYPE_MISMATCH', `The file is ${sniffed.contentType}, but the path says ${type}.`);
    }
    const sha = sha256(input.bytes);
    const now = new Date(Math.floor(Date.now() / 1000) * 1000);
    const db = this.db();
    return db.begin(async (tx) => {
      const rows = await tx<{ id: number }[]>`SELECT id FROM decks WHERE slug = ${slug} AND deleted_at IS NULL FOR UPDATE`;
      const deck = rows[0];
      if (!deck) return null;
      const taken = new Set((await tx<{ path: string }[]>`SELECT path FROM deck_assets WHERE deck_id = ${deck.id}`).map((r) => r.path));
      let path = wanted;
      for (let n = 2; taken.has(path); n++) path = withSuffix(wanted, n);
      if (path.length > 255) throw new AppError(400, 'VALIDATION', 'path: too long.');
      await tx`INSERT IGNORE INTO deck_blobs (sha256, content_type, bytes, created_at) VALUES (${sha}, ${sniffed.contentType}, ${input.bytes}, ${now})`;
      await tx`INSERT INTO deck_assets (deck_id, path, sha256) VALUES (${deck.id}, ${path}, ${sha})`;
      return { path, contentType: sniffed.contentType, size: input.bytes.length };
    });
  }

  /** Removes an asset mapping (the blob stays: snapshots may use it). 409 ASSET_IN_USE while the markdown references it; false when the deck or asset is unknown. */
  async removeAsset(slug: string, assetPath: string): Promise<boolean> {
    if (!SLUG_PATTERN.test(slug)) return false;
    return this.db().begin(async (tx) => {
      const rows = await tx<{ id: number; markdown: string }[]>`SELECT id, markdown FROM decks WHERE slug = ${slug} AND deleted_at IS NULL FOR UPDATE`;
      const deck = rows[0];
      if (!deck) return false;
      const exists = await tx<{ path: string }[]>`SELECT path FROM deck_assets WHERE deck_id = ${deck.id} AND path = ${assetPath}`;
      if (!exists[0]) return false;
      if (referencesAsset(deck.markdown, assetPath)) {
        throw new AppError(409, 'ASSET_IN_USE', 'The image is still used in the deck.');
      }
      await tx`DELETE FROM deck_assets WHERE deck_id = ${deck.id} AND path = ${assetPath}`;
      return true;
    });
  }

  // ---- editing internals ----

  private tryRender(slug: string, markdown: string, themes: Themes, strict = false): { rendered: RenderedDeck | null; error: { message: string; slide: number | null } | null } {
    try {
      return { rendered: this.render(slug, markdown, `/api/decks/${slug}/assets`, 'x', themes, strict), error: null };
    } catch (err) {
      return { rendered: null, error: { message: err instanceof DeckError ? err.message : deckErrorMessage(err), slide: err instanceof DeckError ? (err.slide ?? null) : null } };
    }
  }

  /** Inserts a new app deck under the first free slug (`base`, `base-2`, ...; deleted decks keep theirs); copies the assets of `copyAssetsFrom`. */
  private async insertNewDeck(base: string, folder: string, title: string, markdown: string, teacherId: number, via: DeckVia, copyAssetsFrom: number | null, strict = true): Promise<DeckRecord> {
    const db = this.db();
    const themes = await this.loadThemes(db);
    const now = new Date(Math.floor(Date.now() / 1000) * 1000);
    for (let n = 1; n <= 1000; n++) {
      const slug = n === 1 ? base : `${base.slice(0, 80 - String(n).length - 1).replace(/-+$/, '')}-${n}`;
      // A copy of a deck is not an edit: it is checked as strictly as the original was (an untouched legacy deck stays valid).
      const { rendered, error } = this.tryRender(slug, markdown, themes, strict);
      const slideCount = rendered ? rendered.slides.filter((s) => s.kind !== 'dashboard').length : 0;
      const exerciseSlideCount = rendered ? rendered.slides.filter((s) => s.kind === 'exercise').length : 0;
      try {
        await db.begin(async (tx) => {
          const res = await tx`
            INSERT INTO decks (slug, folder, title, markdown, revision, slide_count, exercise_slide_count, parse_error,
                               good_markdown, good_revision, created_at, created_by, updated_at, updated_by, updated_via, source)
            VALUES (${slug}, ${folder}, ${(rendered ? rendered.title : title).slice(0, 200)}, ${markdown}, 1, ${slideCount}, ${exerciseSlideCount},
                    ${error?.message ?? null}, ${rendered ? markdown : null}, ${rendered ? 1 : null}, ${now}, ${teacherId}, ${now}, ${teacherId}, ${via}, 'app')
          `;
          await addOwner(tx, res.lastInsertRowid, teacherId);
          if (copyAssetsFrom !== null) {
            await tx`INSERT INTO deck_assets (deck_id, path, sha256) SELECT ${res.lastInsertRowid}, path, sha256 FROM deck_assets WHERE deck_id = ${copyAssetsFrom}`;
          }
        });
      } catch (err) {
        if ((err as { code?: string }).code === 'ER_DUP_ENTRY') continue;
        throw err;
      }
      return (await this.getSummary(slug))!;
    }
    throw new AppError(500, 'INTERNAL', 'No free slug.');
  }

  // ---- internals ----

  /** `strict` (writes) rejects a slide with several exercises; reading stays lenient so old content renders. */
  private render(slug: string, markdown: string, assetBase: string, version: string, themes: Themes, strict = false): RenderedDeck {
    return parseDeck({ slug, markdown, themes: themes.css, assetBase, version, ...(strict ? { maxExercisesPerSlide: 1 } : {}) });
  }

  /** The themes, re-read only when their hash changed (one small query per call). */
  private async loadThemes(db: SQLInstance): Promise<Themes> {
    const stamps = await db<{ name: string; h: string }[]>`SELECT name, SHA2(css, 256) AS h FROM deck_themes ORDER BY name`;
    const stamp = themesStamp(stamps);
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

// ---- editing helpers (pure) ----

const COPY_PREFIX = 'Kopie von ';

export interface DeckExport {
  slug: string;
  folder: string;
  markdown: string;
  assets: { path: string; bytes: Buffer }[];
}

export interface DeckAssetInfo {
  path: string;
  contentType: string;
  size: number;
}

export interface DeckSourceInfo {
  slug: string;
  folder: string;
  title: string;
  markdown: string;
  revision: number;
  assets: DeckAssetInfo[];
  updatedAt: string;
  updatedBy: string | null;
  updatedVia: DeckVia;
  public: boolean;
  publicUrl: string | null;
  /** Set when the stored markdown does not render (the slide number is only known right after a save). */
  error?: { message: string; slide: number | null };
}

export interface SaveSourceResult {
  revision: number;
  title: string;
  slideCount: number;
  exerciseSlideCount: number;
  error?: { message: string; slide: number | null };
}

const UMLAUTS: Record<string, string> = { ä: 'ae', ö: 'oe', ü: 'ue', Ä: 'ae', Ö: 'oe', Ü: 'ue', ß: 'ss' };

/** Slug of a new deck: folder and title, lower case, umlauts transliterated, `a-z0-9-` only, at most 74 characters (room for a suffix). */
export function slugFor(folder: string, title: string): string {
  const slug = `${folder} ${title}`
    .replace(/[äöüÄÖÜß]/g, (c) => UMLAUTS[c]!)
    .normalize('NFKD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 74)
    .replace(/-+$/, '');
  return slug || 'deck';
}

const yamlString = (title: string) => `"${title.replace(/\\/g, '/').replace(/"/g, '\u201d')}"`;

/** The markdown of a new deck: title slide and one bullet slide. */
export function deckTemplate(title: string): string {
  const t = title.replace(/\\/g, '/').replace(/"/g, '\u201d');
  return `---\nmarp: true\ntheme: spengergasse\ntitle: ${yamlString(title)}\npaginate: true\nsize: 16:9\nlang: de\n---\n\n<!-- _class: lead -->\n\n# ${t}\n\n---\n\n## Überschrift\n\n- Erster Punkt\n`;
}

/** The markdown with the front matter `title:` set (added to, or created in, the front matter). */
export function withTitle(markdown: string, title: string): string {
  const line = `title: ${yamlString(title)}`;
  const fm = /^---\r?\n([\s\S]*?)\r?\n---/.exec(markdown);
  if (!fm) return `---\nmarp: true\n${line}\n---\n\n${markdown}`;
  const body = /^title:.*$/m.test(fm[1]!) ? fm[1]!.replace(/^title:.*$/m, () => line) : `${fm[1]}\n${line}`;
  return `---\n${body}\n---${markdown.slice(fm[0].length)}`;
}

export interface SniffedImage {
  contentType: string;
  ext: string;
}

/** An SVG prolog: comments and an svg DOCTYPE (internal subset allowed), in any order (Graphviz puts comments after it). */
const SVG_PROLOG = /^(<\?xml[^>]*\?>\s*)?(?:(?:<!--[\s\S]*?-->|<!DOCTYPE\s+svg(?:[^>[]|\[[\s\S]*?\])*>)\s*)*<svg[\s>/]/i;

/** The image type by magic bytes; null for anything else. SVG must be text with an `<svg` root. */
export function sniffImage(b: Buffer): SniffedImage | null {
  const starts = (...bytes: number[]) => bytes.every((v, i) => b[i] === v);
  if (starts(0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a)) return { contentType: 'image/png', ext: '.png' };
  if (starts(0xff, 0xd8, 0xff)) return { contentType: 'image/jpeg', ext: '.jpg' };
  if (b.subarray(0, 6).toString('latin1') === 'GIF87a' || b.subarray(0, 6).toString('latin1') === 'GIF89a') return { contentType: 'image/gif', ext: '.gif' };
  if (b.subarray(0, 4).toString('latin1') === 'RIFF' && b.subarray(8, 12).toString('latin1') === 'WEBP') return { contentType: 'image/webp', ext: '.webp' };
  const head = b.subarray(0, 4096).toString('utf8').replace(/^\uFEFF/, '').trimStart();
  if (SVG_PROLOG.test(head)) return { contentType: 'image/svg+xml', ext: '.svg' };
  return null;
}

/** `images/<name>` safe part: letters, digits, `.`, `_`, `-`; the extension comes from the sniffed type. */
function sanitiseFilename(filename: string, ext: string): string {
  const base = filename.split(/[\\/]/).pop()!.replace(/\.[^.]*$/, '');
  const clean = base
    .replace(/[äöüÄÖÜß]/g, (c) => UMLAUTS[c]!)
    .normalize('NFKD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[^A-Za-z0-9_-]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 80);
  return `${clean || 'image'}${ext}`;
}

function withSuffix(p: string, n: number): string {
  const dot = p.lastIndexOf('.');
  return dot > p.lastIndexOf('/') ? `${p.slice(0, dot)}-${n}${p.slice(dot)}` : `${p}-${n}`;
}

/** True when the markdown mentions the asset path (plain, `./`-prefixed or URL-encoded) as a whole path. */
export function referencesAsset(markdown: string, assetPath: string): boolean {
  for (const form of new Set([assetPath, encodeURI(assetPath)])) {
    const re = new RegExp(`(?<![A-Za-z0-9_./-])(?:\\./)?${form.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}(?![A-Za-z0-9_-]|\\.[A-Za-z0-9])`);
    if (re.test(markdown)) return true;
  }
  return false;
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

// ---- BEGIN import tool additions (hashing helper) ----

/** Hash of one asset's bytes as stored in `deck_blobs.sha256` and in asset maps. */
export function deckBlobHash(bytes: Buffer): string {
  return sha256(bytes);
}

// ---- END import tool additions ----
