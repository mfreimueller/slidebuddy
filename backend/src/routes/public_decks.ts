import { createHash } from 'node:crypto';
import { Hono, type Context } from 'hono';
import { getDb } from '../db/connection.js';
import { AppError } from '../errors.js';
import type { PublicDeckResponse } from '../lib/api_types.js';
import { assertNotGuessing, recordGuessMiss } from '../lib/code_guess.js';
import { findPublicDeck } from '../lib/decks/public.js';
import { getDeckStore } from '../lib/decks/store.js';
import { publicView } from '../lib/grading.js';
import { exerciseSeed, publicExerciseId } from '../lib/public_ids.js';

// Anonymous (docs/spec-ownership-public-auth.md §4.2): the unguessable link is the credential, so unknown ids count as wrong
// guesses exactly like review codes. Nothing here may carry a solution or an internal exercise id.
export const publicDeckRoutes = new Hono();

publicDeckRoutes.get('/:publicId', async (c) => {
  assertNotGuessing(c);
  const ref = await findPublicDeck(getDb(), c.req.param('publicId'));
  if (!ref) return notFound(c);
  const deck = await getDeckStore().getDeck(ref.slug);
  if (!deck) return notFound(c);

  const etag = `"${createHash('sha256').update(`${ref.id}:${ref.revision}:${ref.publicId}:${deck.version}`).digest('hex').slice(0, 32)}"`;
  const headers = { ETag: etag, 'Cache-Control': 'no-cache', 'X-Robots-Tag': 'noindex' };
  if (c.req.header('If-None-Match') === etag) return c.body(null, 304, headers);

  const body: PublicDeckResponse = {
    title: deck.title,
    css: deck.css,
    slides: deck.slides.flatMap<PublicDeckResponse['slides'][number]>((s) => {
      if (s.kind === 'dashboard') return [];
      if (s.kind === 'slide') return [{ index: s.index, kind: 'slide', html: s.html }];
      const exercises = s.exercises.map((ex) => publicView(ex, exerciseSeed(ref.secret, ex.id), publicExerciseId(ref.secret, ex.id)));
      return [{ index: s.index, kind: 'exercise', html: s.html, exercises }];
    }),
  };
  return c.json(body, 200, headers);
});

function notFound(c: Context): never {
  recordGuessMiss(c);
  throw new AppError(404, 'NOT_FOUND', 'This deck is not available.');
}
