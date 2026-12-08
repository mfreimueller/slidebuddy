import { Hono, type Context } from 'hono';
import { z } from 'zod';
import { AppError } from '../errors.js';
import type { DeckPrintResponse, FolderActionResponse, DeckPublicResponse, DeckSourceResponse, RenderSlideResponse } from '../lib/api_types.js';
import { getDb } from '../db/connection.js';
import { isArchived } from '../lib/courses.js';
import { atLeast, deckAccessMap, requireDeckAccess, type DeckAccess } from '../lib/deck_access.js';
import { rotateDeckPublic, setDeckPublic } from '../lib/decks/public.js';
import { addEditor, listMembers, removeMember, transferOwnership } from '../lib/decks/members.js';
import { allDecksZip, deckZip, safeFileName } from '../lib/decks/download.js';
import { getDeckStore, MAX_ASSET_BYTES, type DeckSummary } from '../lib/decks/store.js';
import { limitBody, parseJson, safeHeaders } from '../lib/http.js';
import { getRoster } from '../lib/roster/index.js';
import { deckAuth, type DeckVariables } from '../middleware/deck_auth.js';

// A teacher sees and changes only the decks they have access to (docs/spec-ownership-public-auth.md §3.2): owner,
// editor, or `use` through a course of theirs that has the deck assigned. Without any access a deck does not exist
// (404 DECK_NOT_FOUND, never 403); with some but not enough access the answer is 403 DECK_FORBIDDEN.
// The only router that accepts agent tokens, and only on the routes allowed in deckAuth (docs/spec-agent-access.md §2.2);
// an agent acts as its teacher, so the same rules apply to it.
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

/** The deck of the path, if the teacher has at least `need` on it (404 / 403 otherwise). */
const requireAccess = (c: Context<{ Variables: DeckVariables }>, slug: string, need: DeckAccess) => requireDeckAccess(getDb(), c.get('teacher'), slug, need);

teacherDeckRoutes.get('/', async (c) => {
  const teacher = c.get('teacher');
  const [listing, access] = await Promise.all([getDeckStore().list(liveCoursePredicate()), deckAccessMap(getDb(), teacher.id, teacher.email)]);
  const decks: DeckSummary[] = listing.decks.flatMap((d) => {
    const level = access.get(d.slug);
    return level ? [{ ...d, access: level }] : [];
  });
  return c.json({ decks, syncedAt: listing.syncedAt });
});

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

teacherDeckRoutes.get('/:slug/source', async (c) => {
  const info = await requireAccess(c, c.req.param('slug'), 'use');
  return c.json({ ...deckOr404(await getDeckStore().getSource(c.req.param('slug'))), access: info.access } satisfies DeckSourceResponse);
});

teacherDeckRoutes.put('/:slug/source', markdownLimit, async (c) => {
  await requireAccess(c, c.req.param('slug'), 'edit');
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

teacherDeckRoutes.get('/:slug/versions', async (c) => {
  await requireAccess(c, c.req.param('slug'), 'use');
  return c.json(deckOr404(await getDeckStore().listVersions(c.req.param('slug'))));
});

teacherDeckRoutes.get('/:slug/versions/:versionId', async (c) => {
  await requireAccess(c, c.req.param('slug'), 'use');
  const version = await getDeckStore().getVersion(c.req.param('slug'), versionId(c));
  if (!version) throw new AppError(404, 'VERSION_NOT_FOUND', 'No such deck or version.');
  return c.json(version);
});

teacherDeckRoutes.post('/:slug/versions/:versionId/restore', async (c) => {
  await requireAccess(c, c.req.param('slug'), 'edit');
  const id = versionId(c);
  const body = await parseJson(c, z.object({ revision: z.number().int().min(0) }));
  return c.json(await getDeckStore().restoreVersion(c.req.param('slug'), id, body.revision, c.get('teacher').id));
});

teacherDeckRoutes.post('/', async (c) => {
  const body = await parseJson(c, z.object({ title: titleSchema, folder: folderSchema.default('') }));
  const deck = await getDeckStore().createDeck({ ...body, teacherId: c.get('teacher').id, via: c.get('via') });
  return c.json({ ...deck, access: 'owner' } satisfies DeckSummary, 201);
});

teacherDeckRoutes.patch('/:slug', async (c) => {
  const { access } = await requireAccess(c, c.req.param('slug'), 'edit');
  const body = await parseJson(c, z.object({ title: titleSchema.optional(), folder: folderSchema.optional() }));
  if (body.title === undefined && body.folder === undefined) throw new AppError(400, 'VALIDATION', 'body: give a title and/or a folder.');
  const store = getDeckStore();
  const deck = deckOr404(await store.updateDeckMeta(c.req.param('slug'), body, c.get('teacher').id, 'teacher'));
  const isLive = liveCoursePredicate();
  return c.json({ ...deck, access, courses: (await store.courseIdsOf(deck.slug)).filter(isLive).length } satisfies DeckSummary);
});

/** Soft-deletes a deck (access already checked): refused with 409 DECK_IN_USE while a course of the current school year uses it. */
async function deleteDeck(slug: string): Promise<void> {
  const store = getDeckStore();
  deckOr404(await store.getSummary(slug));
  // A course the roster no longer knows (or one of an archived year) does not block the deletion.
  const live = (await store.courseIdsOf(slug)).filter(liveCoursePredicate());
  if (live.length > 0) throw new AppError(409, 'DECK_IN_USE', 'The deck is assigned to a course of the current school year.', { courses: live.length });
  if (!(await store.softDeleteDeck(slug))) throw new AppError(404, 'DECK_NOT_FOUND', 'No such deck.');
}

teacherDeckRoutes.delete('/:slug', async (c) => {
  const slug = c.req.param('slug');
  await requireAccess(c, slug, 'owner');
  await deleteDeck(slug);
  return c.body(null, 204);
});

// ---- Folder actions (docs/spec-folder-filter-actions.md §3); agent tokens never get here (deckAuth) ----
// A literal path; there is no POST '/:slug' that could read it as a slug.

/** `to + rest` without leading, trailing or double slashes. */
const joinFolder = (to: string, rest: string): string => `${to}/${rest}`.split('/').filter(Boolean).join('/');

teacherDeckRoutes.post('/folder-actions', async (c) => {
  const body = await parseJson(
    c,
    z
      .object({ folder: folderSchema.refine((f) => f !== '', 'must not be empty'), action: z.enum(['public', 'private', 'delete', 'move']), to: folderSchema.optional() })
      .refine((b) => b.action !== 'move' || b.to !== undefined, { message: 'to: required for move.', path: ['to'] }),
  );
  const teacher = c.get('teacher');
  const store = getDeckStore();
  const [listing, access] = await Promise.all([store.list(liveCoursePredicate()), deckAccessMap(getDb(), teacher.id, teacher.email)]);
  const need: DeckAccess = body.action === 'move' ? 'edit' : 'owner';
  const prefix = `${body.folder}/`;
  const changed: string[] = [];
  const skipped: FolderActionResponse['skipped'] = [];
  for (const deck of listing.decks) {
    const level = access.get(deck.slug);
    if (!level || !(deck.folder === body.folder || deck.folder.startsWith(prefix))) continue;
    if (!atLeast(level, need)) {
      skipped.push({ slug: deck.slug, reason: 'DECK_FORBIDDEN' });
      continue;
    }
    try {
      if (body.action === 'public' || body.action === 'private') deckOr404(await setDeckPublic(getDb(), deck.slug, body.action === 'public'));
      else if (body.action === 'delete') await deleteDeck(deck.slug);
      else {
        const folder = joinFolder(body.to ?? '', deck.folder.slice(body.folder.length));
        if (!folderSchema.safeParse(folder).success) throw new AppError(400, 'VALIDATION', 'The new folder is not valid.');
        if (folder === deck.folder) continue;
        deckOr404(await store.updateDeckMeta(deck.slug, { folder }, teacher.id, 'teacher'));
      }
      changed.push(deck.slug);
    } catch (err) {
      if (!(err instanceof AppError)) throw err;
      skipped.push({ slug: deck.slug, reason: err.code });
    }
  }
  return c.json({ changed, skipped } satisfies FolderActionResponse);
});

teacherDeckRoutes.post('/:slug/duplicate', async (c) => {
  await requireAccess(c, c.req.param('slug'), 'use');
  const copy = deckOr404(await getDeckStore().duplicateDeck(c.req.param('slug'), c.get('teacher').id));
  // The caller owns the copy.
  return c.json({ ...copy, access: 'owner' } satisfies DeckSummary, 201);
});

teacherDeckRoutes.post('/:slug/render', markdownLimit, async (c) => {
  const slug = c.req.param('slug');
  await requireAccess(c, slug, 'use');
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
  await requireAccess(c, slug, 'edit');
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
  await requireAccess(c, slug, 'edit');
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

// Only the decks the teacher may edit: the zip is a backup of what they can restore.
teacherDeckRoutes.get('/download-all.zip', async (c) => {
  const teacher = c.get('teacher');
  const editable = new Set([...(await deckAccessMap(getDb(), teacher.id, teacher.email))].filter(([, a]) => atLeast(a, 'edit')).map(([slug]) => slug));
  const day = new Date().toISOString().slice(0, 10);
  return new Response(allDecksZip(getDeckStore(), editable), { headers: attachment('application/zip', `slidebuddy-decks-${day}.zip`) });
});

teacherDeckRoutes.get('/:slug/download.md', async (c) => {
  await requireAccess(c, c.req.param('slug'), 'use');
  const deck = deckOr404(await getDeckStore().exportDeck(c.req.param('slug')));
  return new Response(deck.markdown, { headers: attachment('text/markdown; charset=utf-8', `${deck.slug}.md`) });
});

teacherDeckRoutes.get('/:slug/download.zip', async (c) => {
  await requireAccess(c, c.req.param('slug'), 'use');
  const deck = deckOr404(await getDeckStore().exportDeck(c.req.param('slug')));
  return new Response(deckZip(deck), { headers: attachment('application/zip', `${deck.slug}.zip`) });
});

// PDF export without starting a presentation: only plain slides, never exercises or dashboards.
teacherDeckRoutes.get('/:slug/print', async (c) => {
  await requireAccess(c, c.req.param('slug'), 'use');
  const deck = await getDeckStore().getDeck(c.req.param('slug'));
  if (!deck) throw new AppError(404, 'DECK_NOT_FOUND', 'No such deck.');
  const body: DeckPrintResponse = {
    title: deck.title,
    css: deck.css,
    slides: deck.slides.filter((s) => s.kind === 'slide').map((s) => ({ index: s.index, html: s.html })),
  };
  return c.json(body);
});

// ---- Members (docs/spec-ownership-public-auth.md §3.4); agent tokens never get here (deckAuth) ----

const memberId = (raw: string | undefined): number => {
  if (!/^[1-9][0-9]{0,9}$/.test(raw ?? '')) throw new AppError(404, 'NOT_FOUND', 'Not found.');
  return Number(raw);
};

teacherDeckRoutes.get('/:slug/members', async (c) => {
  const slug = c.req.param('slug');
  await requireAccess(c, slug, 'use');
  return c.json(await listMembers(getDb(), slug));
});

teacherDeckRoutes.post('/:slug/members', async (c) => {
  const slug = c.req.param('slug');
  await requireAccess(c, slug, 'owner');
  const body = await parseJson(c, z.object({ email: z.string().trim().min(1).max(255), role: z.literal('editor') }));
  return c.json(await addEditor(getDb(), slug, body.email, c.get('teacher').id), 201);
});

// Registered before '/:slug/members/:teacherId' so "transfer" is never read as an id.
teacherDeckRoutes.post('/:slug/members/transfer', async (c) => {
  const slug = c.req.param('slug');
  await requireAccess(c, slug, 'owner');
  const { teacherId } = await parseJson(c, z.object({ teacherId: z.number().int().positive() }));
  return c.json(await transferOwnership(getDb(), slug, c.get('teacher').id, teacherId));
});

// The owner removes an editor; an editor may remove only themselves; the owner cannot be removed.
teacherDeckRoutes.delete('/:slug/members/:teacherId', async (c) => {
  const slug = c.req.param('slug');
  const teacher = c.get('teacher');
  const { access } = await requireAccess(c, slug, 'edit');
  const target = memberId(c.req.param('teacherId'));
  if (access !== 'owner' && target !== teacher.id) throw new AppError(403, 'DECK_FORBIDDEN', 'Only the owner can remove other members.');
  await removeMember(getDb(), slug, target);
  return c.body(null, 204);
});

// ---- Public link (docs/spec-ownership-public-auth.md §4); owner only, agent tokens never get here (deckAuth) ----

teacherDeckRoutes.put('/:slug/public', async (c) => {
  const slug = c.req.param('slug');
  await requireAccess(c, slug, 'owner');
  const body = await parseJson(c, z.object({ public: z.boolean() }));
  return c.json(deckOr404(await setDeckPublic(getDb(), slug, body.public)) satisfies DeckPublicResponse);
});

teacherDeckRoutes.post('/:slug/public/rotate', async (c) => {
  const slug = c.req.param('slug');
  await requireAccess(c, slug, 'owner');
  return c.json(deckOr404(await rotateDeckPublic(getDb(), slug)) satisfies DeckPublicResponse);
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
