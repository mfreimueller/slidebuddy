import { Hono, type Context } from 'hono';
import { AppError } from '../errors.js';
import type { DeckPrintResponse } from '../lib/api_types.js';
import { getDeckStore } from '../lib/decks/store.js';
import { teacherAuth } from '../middleware/teacher_auth.js';

// Visible to every signed-in teacher (one school team).
export const teacherDeckRoutes = new Hono();
teacherDeckRoutes.use('*', teacherAuth);
teacherDeckRoutes.get('/', async (c) => c.json(await getDeckStore().list()));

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
    headers: { 'Content-Type': asset.contentType, 'Cache-Control': 'public, no-cache', ETag: etag },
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
    headers: { 'Content-Type': asset.contentType, 'Cache-Control': 'public, max-age=86400, immutable' },
  });
});
