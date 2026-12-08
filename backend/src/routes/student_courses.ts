import { Hono, type Context } from 'hono';
import { getDb } from '../db/connection.js';
import { sql } from '../db/sql.js';
import { AppError } from '../errors.js';
import type {
  CourseJoinResponse,
  ReviewResponse,
  StudentCourseResponse,
  StudentMeResponse,
  StudentSlideResponse,
} from '../lib/api_types.js';
import { coursesOfStudentWithAdded } from '../lib/course_students.js';
import { listCourseDecks, type CourseDeckRow } from '../lib/course_decks.js';
import { isArchived } from '../lib/courses.js';
import type { RenderedDeck } from '../lib/decks/parse.js';
import { getDeckStore } from '../lib/decks/store.js';
import { safeHeaders } from '../lib/http.js';
import { initials, joinAsStudent } from '../lib/participants.js';
import { hit } from '../lib/rate_limit.js';
import { findLiveForCourse } from '../lib/presentations.js';
import { getRoster, type Course } from '../lib/roster/index.js';
import { refreshRoster, requireCourseAccess } from '../lib/student_auth.js';
import { reviewSlide, reviewSlides } from '../lib/review_slides.js';
import { isSlideVisible, visibleSlides } from '../lib/visibility.js';
import { studentSessionAuth, type StudentSessionVariables } from '../middleware/student_session.js';

// Course-scoped student API (spec §6). Every route checks the session first and the course access
// (roster, revoke, deleted year) on every request.
export const studentCourseRoutes = new Hono<{ Variables: StudentSessionVariables }>();
// Not '*': this router shares the /api/student prefix with the public student routes.
studentCourseRoutes.use('/me', studentSessionAuth);
studentCourseRoutes.use('/courses/*', studentSessionAuth);

function yearArchived(course: Course): boolean {
  const year = getRoster()?.listing().years.find((y) => y.id === course.schoolYearId);
  return year ? isArchived(year) : false;
}

studentCourseRoutes.get('/me', async (c) => {
  const db = getDb();
  const { email } = c.get('student');
  await refreshRoster(db);
  const mine = await coursesOfStudentWithAdded(db, email);
  const blocked = new Set<string>();
  const live = new Set<string>();
  const unlocked = new Map<string, number>();
  if (mine.length > 0) {
    const ids = mine.map((m) => m.id);
    const blocks = await db<{ courseId: string }[]>`
      SELECT course_id AS courseId FROM course_blocks WHERE email = ${email} AND course_id IN ${sql(ids)}
    `;
    for (const b of blocks) blocked.add(b.courseId);
    const running = await db<{ courseId: string }[]>`
      SELECT course_id AS courseId FROM presentations WHERE status = 'live' AND course_id IN ${sql(ids)}
    `;
    for (const r of running) live.add(r.courseId);
    const decks = await db<{ courseId: string; n: number }[]>`
      SELECT course_id AS courseId, COUNT(*) AS n FROM course_decks
      WHERE unlocked_to >= 1 AND course_id IN ${sql(ids)} GROUP BY course_id
    `;
    for (const d of decks) unlocked.set(d.courseId, Number(d.n));
  }
  const courses = mine
    .filter((m) => !blocked.has(m.id))
    .map((m) => ({
      id: m.id,
      name: m.name,
      schoolYearId: m.schoolYearId,
      archived: yearArchived(m),
      live: live.has(m.id),
      deckCount: unlocked.get(m.id) ?? 0,
    }))
    // Current first, then newest year, then by name.
    .sort(
      (a, b) =>
        Number(a.archived) - Number(b.archived) ||
        b.schoolYearId.localeCompare(a.schoolYearId) ||
        a.name.localeCompare(b.name)
    );
  const name = mine[0]?.students.find((s) => s.email === email)?.name ?? '';
  return c.json({ email, name, courses } satisfies StudentMeResponse);
});

/** The signed-in student's course, after the full access check. */
async function accessFor(c: Context<{ Variables: StudentSessionVariables }>): Promise<Course> {
  return requireCourseAccess(getDb(), c.get('student').email, c.req.param('id') ?? '');
}

studentCourseRoutes.get('/courses/:id', async (c) => {
  const db = getDb();
  await refreshRoster(db);
  const course = await accessFor(c);
  const store = getDeckStore();
  const running = await findLiveForCourse(db, course.id);
  const rows = (await listCourseDecks(db, course.id)).filter((d) => d.unlockedTo >= 1);
  const decks: StudentCourseResponse['decks'] = [];
  for (const r of rows) {
    // The deck review really serves (the pinned snapshot of an archived course), so the counts match what opens.
    const served = await servedDeck(course, r);
    if (!served) continue;
    const kinds = served.deck.slides.map((s) => s.kind);
    decks.push({
      slug: r.deckSlug,
      title: served.deck.title,
      unlockedTo: r.unlockedTo,
      slideCount: kinds.length,
      // Plain slides only (what a PDF contains): review also lists exercises, but they are not counted here.
      openSlides: visibleSlides(kinds, reviewContext(r)).filter((i) => kinds[i - 1] === 'slide').length,
      totalOpenSlides: visibleSlides(kinds, { mode: 'review', maxSlide: kinds.length }).filter((i) => kinds[i - 1] === 'slide').length,
    });
  }
  const liveDeck = running ? await store.getDeck(running.deckSlug) : null;
  const body: StudentCourseResponse = {
    id: course.id,
    name: course.name,
    subject: course.subject,
    schoolYearId: course.schoolYearId,
    archived: yearArchived(course),
    live: running ? { slug: running.deckSlug, title: liveDeck?.title ?? running.deckSlug } : null,
    decks,
  };
  return c.json(body);
});

// Join the running course presentation: no code needed, the session is the credential.
studentCourseRoutes.post('/courses/:id/live/join', async (c) => {
  const course = await accessFor(c);
  const db = getDb();
  // Every call rotates the participant token (the old device stops working): keep it from being a hammer.
  if (!hit(`course-join:${c.get('student').email}`, 20, 60_000)) {
    throw new AppError(429, 'RATE_LIMITED', 'Too many requests. Please wait a moment.');
  }
  const running = await findLiveForCourse(db, course.id);
  if (!running || running.liveCode === null) throw new AppError(404, 'NOT_LIVE', 'No presentation is running right now.');
  const email = c.get('student').email;
  const name = course.students.find((s) => s.email === email)?.name ?? email;
  const joined = await joinAsStudent(db, running.id, email, name);
  return c.json(
    { code: running.liveCode, token: joined.token, name: joined.name, initials: initials(joined.name) } satisfies CourseJoinResponse,
    201
  );
});

// Review of one assigned deck

interface Reviewable {
  row: CourseDeckRow;
  deck: RenderedDeck;
  /** Snapshot the deck is served at (archived course with a pin), else null = current version. */
  pinnedSnapshotId: number | null;
}

/** The deck review serves for an assigned deck, or null when it is gone. */
async function servedDeck(course: Course, row: CourseDeckRow): Promise<Omit<Reviewable, 'row'> | null> {
  // Archived year: serve the deck as it was when the year was archived; fall back to the current version if that is gone.
  const store = getDeckStore();
  const pinned = row.pinnedSnapshotId && yearArchived(course) ? await store.getSnapshot(row.pinnedSnapshotId) : null;
  const deck = pinned ?? (await store.getDeck(row.deckSlug));
  return deck ? { deck, pinnedSnapshotId: pinned ? row.pinnedSnapshotId : null } : null;
}

async function reviewable(c: Context<{ Variables: StudentSessionVariables }>): Promise<Reviewable> {
  const course = await accessFor(c);
  const slug = c.req.param('slug') ?? '';
  const row = (await listCourseDecks(getDb(), course.id)).find((d) => d.deckSlug === slug);
  // Not assigned and not unlocked look the same.
  if (!row || row.unlockedTo < 1) throw new AppError(404, 'NOT_FOUND', 'Not found.');
  const served = await servedDeck(course, row);
  if (!served) throw new AppError(404, 'DECK_NOT_FOUND', 'This deck is no longer available.');
  return { row, ...served };
}

const reviewKey = (c: Context<{ Variables: StudentSessionVariables }>, row: CourseDeckRow): string =>
  `review:course:${c.req.param('id') ?? ''}:${row.deckSlug}`;

const reviewContext = (row: CourseDeckRow) => ({ mode: 'review', maxSlide: row.unlockedTo }) as const;

studentCourseRoutes.get('/courses/:id/decks/:slug', async (c) => {
  const { row, deck } = await reviewable(c);
  const body: ReviewResponse = {
    title: deck.title,
    maxSlide: row.unlockedTo,
    css: deck.css,
    slides: reviewSlides(deck, row.unlockedTo, reviewKey(c, row)),
  };
  return c.json(body);
});

studentCourseRoutes.get('/courses/:id/decks/:slug/slides/:i', async (c) => {
  const { row, deck } = await reviewable(c);
  const i = Number(c.req.param('i'));
  const slide = Number.isInteger(i) ? deck.slides[i - 1] : undefined;
  if (!slide) throw new AppError(404, 'NOT_FOUND', 'No such slide.');
  if (!isSlideVisible(deck.slides.map((s) => s.kind), reviewContext(row), i)) {
    throw new AppError(403, 'SLIDE_LOCKED', 'This slide is not unlocked.');
  }
  return c.json(reviewSlide(slide, reviewKey(c, row)) satisfies StudentSlideResponse);
});

studentCourseRoutes.get('/courses/:id/decks/:slug/deck-css', async (c) => {
  const { deck } = await reviewable(c);
  return c.body(deck.css, 200, { 'Content-Type': 'text/css; charset=utf-8', 'Cache-Control': 'private, max-age=3600' });
});

// Images of a deck the student may review (the public /api/decks/:slug/assets route stays as it is).
studentCourseRoutes.get('/courses/:id/decks/:slug/assets/*', async (c) => {
  const { row, pinnedSnapshotId } = await reviewable(c);
  const marker = `/${row.deckSlug}/assets/`;
  let rel: string;
  try {
    rel = decodeURIComponent(c.req.path.slice(c.req.path.indexOf(marker) + marker.length));
  } catch {
    return c.notFound();
  }
  const asset = pinnedSnapshotId
    ? await getDeckStore().readSnapshotAsset(pinnedSnapshotId, rel, row.deckSlug)
    : await getDeckStore().readAsset(row.deckSlug, rel);
  if (!asset) return c.notFound();
  return new Response(new Uint8Array(asset.body), {
    headers: { 'Content-Type': asset.contentType, 'Cache-Control': 'private, max-age=3600', ...safeHeaders(asset.contentType) },
  });
});
