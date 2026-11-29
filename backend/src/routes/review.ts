import { Hono } from 'hono';
import { getDb } from '../db/connection.js';
import { AppError } from '../errors.js';
import { normaliseCode } from '../lib/access_code.js';
import type { ReviewCodeListItem, ReviewResponse } from '../lib/api_types.js';
import { assertNotGuessing, codeNotFound } from '../lib/code_guess.js';
import { getDeckStore } from '../lib/decks/store.js';
import { parseId } from '../lib/http.js';
import { findActiveReviewCode, listReviewCodes, revokeReviewCode } from '../lib/review_codes.js';
import { visibleSlides } from '../lib/visibility.js';
import { teacherAuth, type TeacherVariables } from '../middleware/teacher_auth.js';

export const teacherReviewCodeRoutes = new Hono<{ Variables: TeacherVariables }>();
teacherReviewCodeRoutes.use('*', teacherAuth);

teacherReviewCodeRoutes.get('/', async (c) => {
  const codes = await listReviewCodes(getDb(), c.get('teacher').id);
  const store = getDeckStore();
  const items: ReviewCodeListItem[] = await Promise.all(
    codes.map(async (rc) => ({
      id: rc.id,
      deckSlug: rc.deckSlug,
      // The deck may have been deleted from the repo since; the slug still identifies it.
      deckTitle: (await store.getSummary(rc.deckSlug))?.title ?? rc.deckSlug,
      code: rc.code,
      maxSlide: rc.maxSlide,
      label: rc.label,
      createdAt: rc.createdAt,
      revokedAt: rc.revokedAt,
    }))
  );
  return c.json(items);
});

teacherReviewCodeRoutes.delete('/:id', async (c) => {
  if (!(await revokeReviewCode(getDb(), c.get('teacher').id, parseId(c.req.param('id'))))) {
    throw new AppError(404, 'NOT_FOUND', 'Review code not found.');
  }
  return c.json({ ok: true });
});

// Public and unauthenticated: the code is the credential, so wrong guesses are rate-limited
// exactly like the student lookup.
export const reviewRoutes = new Hono();

reviewRoutes.get('/:code', async (c) => {
  assertNotGuessing(c);
  const code = normaliseCode(c.req.param('code'));
  const review = code ? await findActiveReviewCode(getDb(), code) : null;
  if (!review) return codeNotFound(c);
  const deck = await getDeckStore().getDeck(review.deckSlug);
  if (!deck) throw new AppError(404, 'DECK_NOT_FOUND', 'This deck is no longer available.');

  const allowed = new Set(visibleSlides(deck.slides.map((s) => s.kind), { mode: 'review', maxSlide: review.maxSlide }));
  const body: ReviewResponse = {
    title: deck.title,
    maxSlide: review.maxSlide,
    css: deck.css,
    slides: deck.slides.filter((s) => allowed.has(s.index)).map((s) => ({ index: s.index, html: s.html })),
  };
  return c.json(body);
});
