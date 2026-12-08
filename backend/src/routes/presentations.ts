import { Hono } from 'hono';
import { z } from 'zod';
import { getDb } from '../db/connection.js';
import type { SQLInstance } from '../db/sql.js';
import { AppError } from '../errors.js';
import {
  answeredByCount,
  answersForExercise,
  answerCounts,
  closeRun,
  revealRun,
  runsForPresentation,
  startRun,
  type ExerciseRun,
} from '../lib/answers.js';
import type {
  CreatePresentationResponse,
  PresentationListItem,
  EndPresentationResponse,
  TeacherDeckResponse,
  TeacherDistribution,
  TeacherPresentationState,
  TeacherRunState,
} from '../lib/api_types.js';
import { requireDeckAccess } from '../lib/deck_access.js';
import { openAnswers, openAnswersCsv } from '../lib/open_answers.js';
import { getDeckStore, presentationDeck } from '../lib/decks/store.js';
import type { RenderedDeck } from '../lib/decks/parse.js';
import { aggregate, type Distribution } from '../lib/grading.js';
import { parseId, parseJson } from '../lib/http.js';
import { getRoster } from '../lib/roster/index.js';
import { teachesCourse } from '../lib/course_teachers.js';
import { kickParticipant, listParticipants } from '../lib/participants.js';
import {
  createPresentation,
  endPresentation,
  findForTeacher,
  findPresentationById,
  goto,
  listForTeacher,
  requireLiveCode,
  requireForTeacher,
  setJoinLocked,
  touch,
  type Presentation,
} from '../lib/presentations.js';
import { createReviewCode } from '../lib/review_codes.js';
import { liveShowCurrent } from '../lib/name_signin.js';
import { visibleSlides } from '../lib/visibility.js';
import { teacherAuth, type TeacherVariables } from '../middleware/teacher_auth.js';

export const teacherPresentationRoutes = new Hono<{ Variables: TeacherVariables }>();
teacherPresentationRoutes.use('*', teacherAuth);

const createSchema = z.object({ deck: z.string().min(1).max(100) });
const endSchema = z.object({
  review: z.enum(['none', 'current', 'all']),
  label: z.string().trim().max(100).optional(),
});
const slideSchema = z.object({ slide: z.number().int() });
const joinLockSchema = z.object({ locked: z.boolean() });

/** The deck of a presentation: the snapshot it started with, so later edits never shift it. */
async function deckOf(p: Presentation): Promise<RenderedDeck> {
  const deck = await presentationDeck(p);
  if (!deck) throw new AppError(404, 'DECK_NOT_FOUND', 'The deck of this presentation is no longer available.');
  return deck;
}

/** The slide an exercise run keeps visible to students: the open one, or one the teacher is still on. */
export function runningSlideOf(p: Presentation, runs: ExerciseRun[]): number | null {
  const open = runs.find((r) => r.phase === 'open');
  if (open) return open.slide;
  return runs.some((r) => r.slide === p.currentSlide) ? p.currentSlide : null;
}

// Correct flags are only for the revealed phase; closed shows the shape of the answers only.
function toTeacherDistribution(d: Distribution, revealed: boolean): TeacherDistribution {
  if (revealed) return d;
  switch (d.kind) {
    case 'mc':
      return { kind: 'mc', options: d.options.map(({ text, count }) => ({ text, count })) };
    case 'text':
      return {
        kind: 'text',
        correctCount: d.correctCount,
        wrongCount: d.wrongCount,
        groups: d.groups.map(({ answer, count }) => ({ answer, count })),
      };
    case 'parsons':
    case 'open':
      return d;
  }
}

async function runState(db: SQLInstance, deck: RenderedDeck, run: ExerciseRun): Promise<TeacherRunState> {
  const exercises = deck.slides[run.slide - 1]?.exercises ?? [];
  const counts = await answerCounts(db, run.id);
  const showDistribution = run.phase !== 'open';
  return {
    slide: run.slide,
    phase: run.phase,
    answeredBy: await answeredByCount(db, run.id),
    exercises: await Promise.all(
      exercises.map(async (ex) => {
        const entry: TeacherRunState['exercises'][number] = { id: ex.id, answered: counts.get(ex.id) ?? 0 };
        if (showDistribution) {
          const answers = await answersForExercise(db, run.id, ex.id);
          entry.distribution = toTeacherDistribution(aggregate(ex, answers), run.phase === 'revealed');
        }
        return entry;
      })
    ),
  };
}

/** Course reference for the projector; the name falls back to the id if the roster lost the course. */
function courseRef(p: Presentation): { id: string; name: string } | null {
  return p.courseId ? { id: p.courseId, name: getRoster()?.course(p.courseId)?.name ?? p.courseId } : null;
}

async function presentationState(db: SQLInstance, p: Presentation, deck: RenderedDeck): Promise<TeacherPresentationState> {
  const runs = await runsForPresentation(db, p.id);
  const kinds = deck.slides.map((s) => s.kind);
  return {
    id: p.id,
    deckSlug: p.deckSlug,
    title: deck.title,
    liveCode: requireLiveCode(p),
    course: courseRef(p),
    startedAt: p.startedAt,
    currentSlide: p.currentSlide,
    maxReached: p.maxReached,
    rev: p.rev,
    deckVersion: deck.version,
    slideCount: deck.slides.length,
    studentVisible: visibleSlides(kinds, {
      mode: 'live',
      maxReached: p.maxReached,
      runningSlide: runningSlideOf(p, runs),
      showCurrent: await liveShowCurrent(db, p.courseId),
    }),
    participants: await listParticipants(db, p.id),
    joinLocked: p.joinLocked,
    runs: await Promise.all(runs.map((r) => runState(db, deck, r))),
  };
}

/** Reloads after a mutation so the response carries the new rev. */
async function freshState(teacherId: number, id: number): Promise<TeacherPresentationState> {
  const db = getDb();
  const p = await requireForTeacher(db, teacherId, id);
  return presentationState(db, p, await deckOf(p));
}

// Running presentations of this teacher, so the deck list can offer "Open control panel".
teacherPresentationRoutes.get('/', async (c) => {
  const list = await listForTeacher(getDb(), c.get('teacher').id);
  const presentations: PresentationListItem[] = await Promise.all(
    list.map(async (p) => ({
      id: p.id,
      deckSlug: p.deckSlug,
      title: (await presentationDeck(p))?.title ?? p.deckSlug,
      liveCode: requireLiveCode(p),
      startedAt: p.startedAt,
      course: courseRef(p),
    }))
  );
  return c.json({ presentations });
});

teacherPresentationRoutes.post('/', async (c) => {
  const { deck: slug } = await parseJson(c, createSchema);
  await requireDeckAccess(getDb(), c.get('teacher'), slug, 'use');
  const snapshotId = await getDeckStore().snapshot(slug);
  const p = await createPresentation(getDb(), c.get('teacher').id, slug, null, snapshotId);
  return c.json({ id: p.id, liveCode: requireLiveCode(p) } satisfies CreatePresentationResponse, 201);
});

teacherPresentationRoutes.get('/:id/deck', async (c) => {
  const p = await requireForTeacher(getDb(), c.get('teacher').id, parseId(c.req.param('id')));
  const deck = await deckOf(p);
  const etag = `"${deck.version}"`;
  if (c.req.header('If-None-Match') === etag) return c.body(null, 304, { ETag: etag });
  const body: TeacherDeckResponse = {
    slug: deck.slug,
    title: deck.title,
    version: deck.version,
    css: deck.css,
    slides: deck.slides.map(({ index, kind, html, exercises }) => ({ index, kind, html, exercises })),
  };
  // Not `public`: the response carries solutions.
  c.header('ETag', etag);
  c.header('Cache-Control', 'private, no-cache');
  return c.json(body);
});

teacherPresentationRoutes.get('/:id', async (c) => {
  const db = getDb();
  const p = await requireForTeacher(db, c.get('teacher').id, parseId(c.req.param('id')));
  // The teacher's 2 s poll is what keeps a presentation from expiring.
  await touch(db, p.id);
  return c.json(await presentationState(db, p, await deckOf(p)));
});

teacherPresentationRoutes.post('/:id/goto', async (c) => {
  const db = getDb();
  const teacherId = c.get('teacher').id;
  const p = await requireForTeacher(db, teacherId, parseId(c.req.param('id')));
  const { slide } = await parseJson(c, slideSchema);
  const deck = await deckOf(p);
  if (slide < 1 || slide > deck.slides.length) {
    throw new AppError(400, 'VALIDATION', `slide: must be between 1 and ${deck.slides.length}.`);
  }
  if (!(await goto(db, p.id, slide))) throw new AppError(404, 'NOT_FOUND', 'Presentation not found.');
  return c.json(await freshState(teacherId, p.id));
});

// Ad-hoc only: a course presentation is joined signed in, so there is nothing to lock.
teacherPresentationRoutes.post('/:id/join-lock', async (c) => {
  const db = getDb();
  const teacherId = c.get('teacher').id;
  const p = await requireForTeacher(db, teacherId, parseId(c.req.param('id')));
  const { locked } = await parseJson(c, joinLockSchema);
  if (p.courseId) throw new AppError(409, 'NOT_AD_HOC', 'Joining by code only exists for ad-hoc presentations.');
  if (!(await setJoinLocked(db, p.id, locked))) throw new AppError(404, 'NOT_FOUND', 'Presentation not found.');
  return c.json(await freshState(teacherId, p.id));
});

// start | close | reveal share validation: the slide has to be an exercise slide of this deck.
for (const action of ['start', 'close', 'reveal'] as const) {
  teacherPresentationRoutes.post(`/:id/exercise/${action}`, async (c) => {
    const db = getDb();
    const teacherId = c.get('teacher').id;
    const p = await requireForTeacher(db, teacherId, parseId(c.req.param('id')));
    const { slide } = await parseJson(c, slideSchema);
    const deck = await deckOf(p);
    if (deck.slides[slide - 1]?.kind !== 'exercise') {
      throw new AppError(400, 'NOT_AN_EXERCISE', 'This slide has no exercises.');
    }
    if (action === 'reveal' && deck.slides[slide - 1]!.exercises.every((ex) => ex.type === 'open')) {
      throw new AppError(409, 'NOTHING_TO_REVEAL', 'Open exercises have no solution to reveal.');
    }
    if (action === 'start') {
      if (p.currentSlide !== slide) throw new AppError(409, 'NOT_ON_SLIDE', 'Go to the exercise slide before starting it.');
      await startRun(db, p.id, slide);
    } else if (action === 'close') {
      await closeRun(db, p.id, slide);
    } else {
      await revealRun(db, p.id, slide);
    }
    return c.json(await freshState(teacherId, p.id));
  });
}

/**
 * The presenter of a running presentation, or any teacher of its course (also after the lesson:
 * ended course presentations stay). Everybody else gets the same 404, so ids cannot be probed.
 */
async function requireOpenAnswersAccess(db: SQLInstance, teacher: { id: number; email: string }, id: number): Promise<Presentation> {
  const own = await findForTeacher(db, teacher.id, id);
  if (own) return own;
  const p = await findPresentationById(db, id);
  const course = p?.courseId ? getRoster()?.course(p.courseId) : undefined;
  if (!p || !course || !(await teachesCourse(db, course, teacher.email))) {
    throw new AppError(404, 'NOT_FOUND', 'Presentation not found.');
  }
  return p;
}

teacherPresentationRoutes.get('/:id/open-answers', async (c) => {
  const db = getDb();
  const p = await requireOpenAnswersAccess(db, c.get('teacher'), parseId(c.req.param('id')));
  const raw = c.req.query('slide');
  let slide: number | undefined;
  if (raw !== undefined) {
    slide = Number(raw);
    if (!Number.isInteger(slide) || slide < 1) throw new AppError(400, 'VALIDATION', 'slide: must be a positive integer.');
  }
  return c.json(await openAnswers(db, p.id, await deckOf(p), slide));
});

teacherPresentationRoutes.get('/:id/open-answers.csv', async (c) => {
  const db = getDb();
  const p = await requireOpenAnswersAccess(db, c.get('teacher'), parseId(c.req.param('id')));
  const csv = openAnswersCsv(await openAnswers(db, p.id, await deckOf(p)));
  const filename = `${p.deckSlug.replace(/[^A-Za-z0-9 ._-]+/g, '_').trim() || 'deck'} open answers.csv`;
  return c.body(csv, 200, {
    'Content-Type': 'text/csv; charset=utf-8',
    'Content-Disposition': `attachment; filename="${filename}"`,
  });
});

teacherPresentationRoutes.post('/:id/participants/:pid/kick', async (c) => {
  const db = getDb();
  const p = await requireForTeacher(db, c.get('teacher').id, parseId(c.req.param('id')));
  if (!(await kickParticipant(db, p.id, parseId(c.req.param('pid'))))) {
    throw new AppError(404, 'NOT_FOUND', 'Participant not found.');
  }
  return c.json({ ok: true });
});

// The review code is created first: if that fails the presentation (and its results) survives
// and the teacher can try again. Ending is final; temporary data cascades away with the row.
teacherPresentationRoutes.post('/:id/end', async (c) => {
  const db = getDb();
  const teacher = c.get('teacher');
  const p = await requireForTeacher(db, teacher.id, parseId(c.req.param('id')));
  const { review, label } = await parseJson(c, endSchema);
  let reviewCode: EndPresentationResponse['reviewCode'] = null;
  if (review !== 'none') {
    // 'current': the class saw the slide the teacher is on, via the projector.
    const maxSlide = review === 'all' ? (await deckOf(p)).slides.length : p.currentSlide;
    const created = await createReviewCode(db, teacher.id, p.deckSlug, maxSlide, label ?? null);
    reviewCode = { code: created.code, maxSlide: created.maxSlide };
  }
  await endPresentation(db, p.id);
  return c.json({ reviewCode } satisfies EndPresentationResponse);
});
