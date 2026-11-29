import { Hono } from 'hono';
import { getDeckRepo } from '../lib/decks/repo.js';
import { readDeckAsset } from '../lib/decks/assets.js';
import { teacherAuth } from '../middleware/teacher_auth.js';

// Visible to every signed-in teacher (one repo per server).
export const teacherDeckRoutes = new Hono();
teacherDeckRoutes.use('*', teacherAuth);
teacherDeckRoutes.get('/', async (c) => c.json(await getDeckRepo().list()));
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
