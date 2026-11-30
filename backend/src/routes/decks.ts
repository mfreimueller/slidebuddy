import { Hono, type Context } from 'hono';
import { z } from 'zod';
import { AppError } from '../errors.js';
import type { DeckPrintResponse, RenderSlideResponse } from '../lib/api_types.js';
import { isArchived } from '../lib/courses.js';
import { allDecksZip, deckZip, safeFileName } from '../lib/decks/download.js';
import { getDeckStore, MAX_ASSET_BYTES } from '../lib/decks/store.js';
import { limitBody, parseJson } from '../lib/http.js';
import { getRoster } from '../lib/roster/index.js';
import { deckAuth, type DeckVariables } from '../middleware/deck_auth.js';

// Visible to every signed-in teacher (one school team). The only router that accepts agent tokens, and only on
// the routes allowed in deckAuth (docs/spec-agent-access.md §2.2).
export const teacherDeckRoutes = new Hono<{ Variables: DeckVariables }>();
teacherDeckRoutes.use('*', deckAuth);

/** Whether a course counts as in use: the roster knows it and its school year is not archived. */
function liveCoursePredicate(): (courseId: string) => boolean {
  const roster = getRoster();
  const years = new Map((roster?.listing().years ?? []).map((y) => [y.id, y]));
  return (id) => {
    const course = roster?.course(id);
    const year = course && years.get(course.schoolYearId);
    return !!year && !isArchived(year);
  };
}

teacherDeckRoutes.get('/', async (c) => c.json(await getDeckStore().list(liveCoursePredicate())));

// ---- Editing (docs/spec-deck-editor.md §4) ----

const MAX_MARKDOWN_BYTES = 1024 * 1024;
const noControl = (s: string) => !/[\u0000-\u001f\u007f]/.test(s);
const titleSchema = z.string().trim().min(1).max(200).refine(noControl, 'must be a single line');
const folderSchema = z
  .string()
  .max(255)
  .refine(noControl, 'must be a single line')
  .transform((f) => f.trim().replace(/^\/+|\/+$/g, ''))
  .refine((f) => !f.split('/').some((seg) => seg === '..'), 'must not contain ..');

const deckOr404 = <T>(value: T | null): T => {
  if (value === null) throw new AppError(404, 'DECK_NOT_FOUND', 'No such deck.');
  return value;
};

// The routes with bigger bodies than the 64 KB default of app.ts. Their limits come after deckAuth, so a
// big unauthenticated body is answered 401 without being read. The store checks the real sizes again.
export const DECK_BODY_ROUTE = /^\/api\/teacher\/decks\/[^/]+\/(source|render|assets)$/;
const markdownLimit = limitBody(2 * MAX_MARKDOWN_BYTES);
const assetLimit = limitBody(MAX_ASSET_BYTES + 1024 * 1024);

teacherDeckRoutes.get('/:slug/source', async (c) => c.json(deckOr404(await getDeckStore().getSource(c.req.param('slug')))));

teacherDeckRoutes.put('/:slug/source', markdownLimit, async (c) => {
  const body = await parseJson(c, z.object({ markdown: z.string(), revision: z.number().int().min(0) }));
  if (Buffer.byteLength(body.markdown) > MAX_MARKDOWN_BYTES) throw new AppError(413, 'PAYLOAD_TOO_LARGE', 'The deck is larger than 1 MB.');
  return c.json(await getDeckStore().saveSource(c.req.param('slug'), body.markdown, body.revision, c.get('teacher').id, c.get('via')));
});

// ---- History (docs/spec-agent-access.md §3.4) ----

/** The numeric id of a version in the path; anything else is no version. */
function versionId(c: Context): number {
  const raw = c.req.param('versionId') ?? '';
  if (!/^[1-9][0-9]{0,9}$/.test(raw)) throw new AppError(404, 'VERSION_NOT_FOUND', 'No such version.');
  return Number(raw);
}

teacherDeckRoutes.get('/:slug/versions', async (c) => c.json(deckOr404(await getDeckStore().listVersions(c.req.param('slug')))));

teacherDeckRoutes.get('/:slug/versions/:versionId', async (c) => {
  const version = await getDeckStore().getVersion(c.req.param('slug'), versionId(c));
  if (!version) throw new AppError(404, 'VERSION_NOT_FOUND', 'No such deck or version.');
  return c.json(version);
});

teacherDeckRoutes.post('/:slug/versions/:versionId/restore', async (c) => {
  const id = versionId(c);
  const body = await parseJson(c, z.object({ revision: z.number().int().min(0) }));
  return c.json(await getDeckStore().restoreVersion(c.req.param('slug'), id, body.revision, c.get('teacher').id));
});

teacherDeckRoutes.post('/', async (c) => {
  const body = await parseJson(c, z.object({ title: titleSchema, folder: folderSchema.default('') }));
  const deck = await getDeckStore().createDeck({ ...body, teacherId: c.get('teacher').id, via: c.get('via') });
  return c.json(deck, 201);
});

teacherDeckRoutes.patch('/:slug', async (c) => {
  const body = await parseJson(c, z.object({ title: titleSchema.optional(), folder: folderSchema.optional() }));
  if (body.title === undefined && body.folder === undefined) throw new AppError(400, 'VALIDATION', 'body: give a title and/or a folder.');
  const store = getDeckStore();
  const deck = deckOr404(await store.updateDeckMeta(c.req.param('slug'), body, c.get('teacher').id, 'teacher'));
  const isLive = liveCoursePredicate();
  return c.json({ ...deck, courses: (await store.courseIdsOf(deck.slug)).filter(isLive).length });
});

teacherDeckRoutes.delete('/:slug', async (c) => {
  const store = getDeckStore();
  const slug = c.req.param('slug');
  deckOr404(await store.getSummary(slug));
  // A course the roster no longer knows (or one of an archived year) does not block the deletion.
  const live = (await store.courseIdsOf(slug)).filter(liveCoursePredicate());
  if (live.length > 0) throw new AppError(409, 'DECK_IN_USE', 'The deck is assigned to a course of the current school year.', { courses: live.length });
  if (!(await store.softDeleteDeck(slug))) throw new AppError(404, 'DECK_NOT_FOUND', 'No such deck.');
  return c.body(null, 204);
});

teacherDeckRoutes.post('/:slug/duplicate', async (c) => {
  const copy = deckOr404(await getDeckStore().duplicateDeck(c.req.param('slug'), c.get('teacher').id));
  return c.json(copy, 201);
});

teacherDeckRoutes.post('/:slug/render', markdownLimit, async (c) => {
  const slug = c.req.param('slug');
  const body = await parseJson(c, z.object({ markdown: z.string(), slide: z.number().int().min(1) }));
  if (Buffer.byteLength(body.markdown) > MAX_MARKDOWN_BYTES) throw new AppError(413, 'PAYLOAD_TOO_LARGE', 'The deck is larger than 1 MB.');
  const store = getDeckStore();
  deckOr404(await store.getSummary(slug));
  const preview = await store.previewSlide(slug, body.markdown, body.slide);
  if (!preview) throw new AppError(400, 'VALIDATION', `slide: the deck has no slide ${body.slide}.`);
  const res: RenderSlideResponse = preview;
  return c.json(res);
});

teacherDeckRoutes.post('/:slug/assets', assetLimit, async (c) => {
  const slug = c.req.param('slug');
  let form: FormData;
  try {
    form = await c.req.formData();
  } catch {
    throw new AppError(400, 'VALIDATION', 'Request body must be multipart/form-data.');
  }
  const file = form.get('file');
  if (!(file instanceof File)) throw new AppError(400, 'VALIDATION', 'file: required.');
  if (file.size > MAX_ASSET_BYTES) throw new AppError(413, 'ASSET_TOO_LARGE', 'Images may be at most 15 MB.');
  const path = form.get('path');
  if (path !== null && typeof path !== 'string') throw new AppError(400, 'VALIDATION', 'path: must be text.');
  const asset = await getDeckStore().addAsset(slug, { filename: file.name, path: path ?? undefined, bytes: Buffer.from(await file.arrayBuffer()) });
  return c.json(deckOr404(asset), 201);
});

teacherDeckRoutes.delete('/:slug/assets/*', async (c) => {
  const slug = c.req.param('slug');
  const rel = assetPath(c, `/${slug}/assets/`);
  if (rel === null || !(await getDeckStore().removeAsset(slug, rel))) throw new AppError(404, 'NOT_FOUND', 'No such deck or asset.');
  return c.body(null, 204);
});

// ---- Downloads (safety net, docs/spec-deck-editor.md §7) ----

const attachment = (type: string, name: string): Record<string, string> => ({
  'Content-Type': type,
  'Content-Disposition': `attachment; filename="${safeFileName(name)}"`,
  'Cache-Control': 'no-store',
});

teacherDeckRoutes.get('/download-all.zip', (c) => {
  const day = new Date().toISOString().slice(0, 10);
  return new Response(allDecksZip(getDeckStore()), { headers: attachment('application/zip', `slidebuddy-decks-${day}.zip`) });
});

teacherDeckRoutes.get('/:slug/download.md', async (c) => {
  const deck = deckOr404(await getDeckStore().exportDeck(c.req.param('slug')));
  return new Response(deck.markdown, { headers: attachment('text/markdown; charset=utf-8', `${deck.slug}.md`) });
});

teacherDeckRoutes.get('/:slug/download.zip', async (c) => {
  const deck = deckOr404(await getDeckStore().exportDeck(c.req.param('slug')));
  return new Response(deckZip(deck), { headers: attachment('application/zip', `${deck.slug}.zip`) });
});

// PDF export without starting a presentation: only plain slides, never exercises or dashboards.
teacherDeckRoutes.get('/:slug/print', async (c) => {
  const deck = await getDeckStore().getDeck(c.req.param('slug'));
  if (!deck) throw new AppError(404, 'DECK_NOT_FOUND', 'No such deck.');
  const body: DeckPrintResponse = {
    title: deck.title,
    css: deck.css,
    slides: deck.slides.filter((s) => s.kind === 'slide').map((s) => ({ index: s.index, html: s.html })),
  };
  return c.json(body);
});

/** The URL-decoded path after `marker` (`/<slug>/assets/`), or null when it is malformed. */
function assetPath(c: Context, marker: string): string | null {
  const raw = c.req.path.slice(c.req.path.indexOf(marker) + marker.length);
  try {
    return decodeURIComponent(raw);
  } catch {
    return null;
  }
}

/**
 * Uploaded files are served from the API origin: never sniffed, and an SVG opened directly runs in a
 * sandbox (no scripts, no same-origin access). As an <img> it is inert anyway.
 */
const safeHeaders = (contentType: string): Record<string, string> => ({
  'X-Content-Type-Options': 'nosniff',
  ...(contentType === 'image/svg+xml' ? { 'Content-Security-Policy': 'sandbox' } : {}),
});

// Public: images are not secret, only slide HTML is gated.
export const deckAssetRoutes = new Hono();

// The current files of a deck. They can change with every save, so the browser revalidates (ETag = content hash).
deckAssetRoutes.get('/:slug/assets/*', async (c) => {
  const slug = c.req.param('slug');
  const rel = assetPath(c, `/${slug}/assets/`);
  const asset = rel === null ? null : await getDeckStore().readAsset(slug, rel);
  if (!asset) return c.notFound();
  const etag = `"${asset.sha256}"`;
  if (c.req.header('If-None-Match') === etag) return c.body(null, 304, { ETag: etag });
  return new Response(new Uint8Array(asset.body), {
    headers: { 'Content-Type': asset.contentType, 'Cache-Control': 'public, no-cache', ETag: etag, ...safeHeaders(asset.contentType) },
  });
});

// The files of a snapshot (running presentations, archived courses). A snapshot never changes.
deckAssetRoutes.get('/:slug/s/:snapshotId/assets/*', async (c) => {
  const slug = c.req.param('slug');
  const snapshotId = c.req.param('snapshotId');
  if (!/^[1-9][0-9]{0,9}$/.test(snapshotId)) return c.notFound();
  const rel = assetPath(c, `/${slug}/s/${snapshotId}/assets/`);
  const asset = rel === null ? null : await getDeckStore().readSnapshotAsset(Number(snapshotId), rel, slug);
  if (!asset) return c.notFound();
  return new Response(new Uint8Array(asset.body), {
    headers: { 'Content-Type': asset.contentType, 'Cache-Control': 'public, max-age=86400, immutable', ...safeHeaders(asset.contentType) },
  });
});
