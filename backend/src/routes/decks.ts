import { Hono } from 'hono';
import { getDeckRepo } from '../lib/decks/repo.js';
import { readDeckAsset } from '../lib/decks/assets.js';
import { AppError } from '../errors.js';
import type { DeckPrintResponse } from '../lib/api_types.js';
import { teacherAuth } from '../middleware/teacher_auth.js';

// Visible to every signed-in teacher (one repo per server).
export const teacherDeckRoutes = new Hono();
teacherDeckRoutes.use('*', teacherAuth);
teacherDeckRoutes.get('/', async (c) => c.json(await getDeckRepo().list()));

// PDF export without starting a presentation: only plain slides, never exercises or dashboards.
teacherDeckRoutes.get('/:slug/print', async (c) => {
  const deck = await getDeckRepo().getDeck(c.req.param('slug'));
  if (!deck) throw new AppError(404, 'DECK_NOT_FOUND', 'No such deck.');
  const body: DeckPrintResponse = {
    title: deck.title,
    css: deck.css,
    slides: deck.slides.filter((s) => s.kind === 'slide').map((s) => ({ index: s.index, html: s.html })),
  };
  return c.json(body);
});

teacherDeckRoutes.post('/sync', async (c) => c.json(await getDeckRepo().sync()));

// Public: images are not secret, only slide HTML is gated.
export const deckAssetRoutes = new Hono();
deckAssetRoutes.get('/:slug/assets/*', async (c) => {
  const slug = c.req.param('slug');
  const marker = `/${slug}/assets/`;
  const raw = c.req.path.slice(c.req.path.indexOf(marker) + marker.length);
  let rel: string;
  try {
    rel = decodeURIComponent(raw);
  } catch {
    return c.notFound();
  }
  const asset = await readDeckAsset(getDeckRepo().dir, slug, rel);
  if (!asset) return c.notFound();
  return new Response(new Uint8Array(asset.body), {
    headers: { 'Content-Type': asset.contentType, 'Cache-Control': 'public, max-age=3600' },
  });
});
