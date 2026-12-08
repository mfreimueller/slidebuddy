import { Hono, type Context } from 'hono';
import { z } from 'zod';
import { getDb } from '../db/connection.js';
import { AppError } from '../errors.js';
import { normaliseCode } from '../lib/access_code.js';
import { findOpenRun, ownAnswerCount, ownAnswers, runsForPresentation, upsertAnswers } from '../lib/answers.js';
import type {
  ExerciseSolution,
  JoinResponse,
  LookupResponse,
  NameSigninListResponse,
  NameSigninRequestResponse,
  NameSigninStatusResponse,
  StudentLoginResponse,
  StudentSessionResponse,
  StudentSlideResponse,
  StudentState,
  SubmitAnswersResponse,
} from '../lib/api_types.js';
import { assertNotGuessing, codeNotFound } from '../lib/code_guess.js';
import type { RenderedDeck } from '../lib/decks/parse.js';
import { getDeckStore, presentationDeck } from '../lib/decks/store.js';
import type { Exercise } from '../lib/exercises.js';
import { answerSchema, grade, parsonsLines, publicView } from '../lib/grading.js';
import { clientIp, parseJson } from '../lib/http.js';
import { listNameSignin, liveShowCurrent, nameSigninStatus, nameSigninUntil, requestNameSignin } from '../lib/name_signin.js';
import { hit } from '../lib/rate_limit.js';
import { cleanName, heartbeat, initials, joinPresentation } from '../lib/participants.js';
import { findByLiveCode, type Presentation } from '../lib/presentations.js';
import { exerciseSeed, publicDeckVersion, publicExerciseId } from '../lib/public_ids.js';
import { findActiveReviewCode } from '../lib/review_codes.js';
import { getRoster } from '../lib/roster/index.js';
import { courseIdByCode, deleteStudentSession, refreshRoster, requestStudentLogin, verifyStudentLogin } from '../lib/student_auth.js';
import { isSlideVisible, visibleSlides } from '../lib/visibility.js';
import { studentAuth, type StudentVariables } from '../middleware/student_auth.js';
import { studentSessionAuth } from '../middleware/student_session.js';
import { bearerToken } from '../middleware/teacher_auth.js';
import { runningSlideOf } from './presentations.js';

export const studentRoutes = new Hono<{ Variables: StudentVariables }>();

const lookupSchema = z.object({ code: z.string().max(40) });
const joinSchema = z.object({ code: z.string().max(40), name: z.string().max(100) });
const loginSchema = z.object({ code: z.string().max(40), email: z.string().trim().email().max(255) });
const verifySchema = z.union([
  z.object({ token: z.string().min(1).max(200) }),
  z.object({ requestId: z.string().length(32), pin: z.string().regex(/^\d{6}$/) }),
]);
const nameListSchema = z.object({ code: z.string().max(40) });
const nameSigninSchema = z.object({ code: z.string().max(40), studentId: z.string().min(1).max(64) });
const nameStatusSchema = z.object({ requestToken: z.string().regex(/^[0-9a-f]{64}$/) });
const answersSchema = z.object({
  slide: z.number().int().min(1),
  answers: z
    .array(z.object({ exerciseId: z.string().min(1).max(40), payload: answerSchema }))
    .min(1)
    .max(50),
});

async function deckOf(p: Presentation): Promise<RenderedDeck> {
  const deck = await presentationDeck(p);
  if (!deck) throw new AppError(404, 'DECK_NOT_FOUND', 'This deck is no longer available.');
  return deck;
}

const deckTitle = async (slug: string): Promise<string> => (await getDeckStore().getSummary(slug))?.title ?? slug;

studentRoutes.post('/lookup', async (c) => {
  const { code } = await parseJson(c, lookupSchema);
  assertNotGuessing(c);
  const normalised = normaliseCode(code);
  const db = getDb();
  if (normalised) {
    const live = await findByLiveCode(db, normalised);
    // A course presentation is joined signed in only; its code is no key for anyone else.
    if (live && !live.courseId) return c.json({ kind: 'live', title: await deckTitle(live.deckSlug) } satisfies LookupResponse);
    const review = await findActiveReviewCode(db, normalised);
    if (review) {
      return c.json({ kind: 'review', title: await deckTitle(review.deckSlug), maxSlide: review.maxSlide } satisfies LookupResponse);
    }
  }
  const courseId = normalised ? await courseIdByCode(db, normalised) : null;
  if (courseId) await refreshRoster(db);
  const course = courseId ? getRoster()?.course(courseId) : null;
  if (course) {
    const nameSignin = (await nameSigninUntil(db, course.id)) !== null;
    return c.json({ kind: 'course', title: course.name, courseId: course.id, nameSignin } satisfies LookupResponse);
  }
  return codeNotFound(c);
});

// Course code + school email: a mail with link and PIN, if the student is on the roster. Always 202.
studentRoutes.post('/login', async (c) => {
  const body = await parseJson(c, loginSchema);
  assertNotGuessing(c);
  const normalised = normaliseCode(body.code);
  const db = getDb();
  const courseId = normalised ? await courseIdByCode(db, normalised) : null;
  if (courseId) await refreshRoster(db);
  if (!courseId || !getRoster()?.course(courseId)) return codeNotFound(c);
  const result = await requestStudentLogin(db, courseId, body.email, clientIp(c));
  return c.json(result satisfies StudentLoginResponse, 202);
});

studentRoutes.post('/login/verify', async (c) => {
  const proof = await parseJson(c, verifySchema);
  return c.json((await verifyStudentLogin(getDb(), proof, clientIp(c))) satisfies StudentSessionResponse);
});

// Sign-in by name: only while the teacher keeps the window open. A class shares one school IP,
// so the limits are generous; they only stop scripts.
const NAME_RATE_WINDOW_MS = 10 * 60_000;

async function nameSigninCourse(c: Context, code: string): Promise<string> {
  assertNotGuessing(c);
  const normalised = normaliseCode(code);
  const db = getDb();
  const courseId = normalised ? await courseIdByCode(db, normalised) : null;
  if (!courseId) return codeNotFound(c);
  return courseId;
}

studentRoutes.post('/name-signin/list', async (c) => {
  const body = await parseJson(c, nameListSchema);
  if (!hit(`name-signin-list-ip:${clientIp(c)}`, 300, NAME_RATE_WINDOW_MS)) {
    throw new AppError(429, 'RATE_LIMITED', 'Too many requests. Please wait a moment.');
  }
  const courseId = await nameSigninCourse(c, body.code);
  return c.json((await listNameSignin(getDb(), courseId)) satisfies NameSigninListResponse);
});

studentRoutes.post('/name-signin', async (c) => {
  const body = await parseJson(c, nameSigninSchema);
  if (!hit(`name-signin-ip:${clientIp(c)}`, 100, NAME_RATE_WINDOW_MS)) {
    throw new AppError(429, 'RATE_LIMITED', 'Too many requests. Please wait a moment.');
  }
  const courseId = await nameSigninCourse(c, body.code);
  const result = (await requestNameSignin(getDb(), courseId, body.studentId)) satisfies NameSigninRequestResponse;
  return c.json(result, 'session' in result ? 200 : 202);
});

// No per-address limit: a class polls every few seconds from one address, and the 256-bit token is the secret.
studentRoutes.post('/name-signin/status', async (c) => {
  const body = await parseJson(c, nameStatusSchema);
  return c.json((await nameSigninStatus(getDb(), body.requestToken)) satisfies NameSigninStatusResponse);
});

studentRoutes.post('/logout', studentSessionAuth, async (c) => {
  await deleteStudentSession(getDb(), bearerToken(c)!);
  return c.body(null, 204);
});

studentRoutes.post('/join', async (c) => {
  const body = await parseJson(c, joinSchema);
  assertNotGuessing(c);
  const normalised = normaliseCode(body.code);
  const db = getDb();
  const live = normalised ? await findByLiveCode(db, normalised) : null;
  if (live?.courseId) throw new AppError(400, 'USE_COURSE', 'This is a course code. Sign in with your school email instead.');
  if (!live) {
    if (normalised && (await findActiveReviewCode(db, normalised))) {
      throw new AppError(400, 'USE_REVIEW', 'This is a review code. Open the review instead of joining.');
    }
    if (normalised && (await courseIdByCode(db, normalised))) {
      throw new AppError(400, 'USE_COURSE', 'This is a course code. Sign in with your school email instead.');
    }
    return codeNotFound(c);
  }
  const name = cleanName(body.name);
  if (name.length < 1 || name.length > 60) {
    throw new AppError(400, 'VALIDATION', 'name: please enter your name (max 60 characters).');
  }
  if (live.joinLocked) throw new AppError(403, 'JOIN_LOCKED', 'The teacher closed joining. Ask them to open it again.');
  // Counts real join attempts only; a class of 30 to 35 behind one address stays far below it.
  if (!hit(`join-ip:${clientIp(c)}`, 120, 60_000)) {
    throw new AppError(429, 'RATE_LIMITED', 'Too many requests. Please wait a moment.');
  }
  const joined = await joinPresentation(db, live.id, name);
  return c.json({ token: joined.token, name: joined.name, initials: initials(joined.name) } satisfies JoinResponse, 201);
});

// Everything under /p/:code needs a participant of exactly that presentation.
studentRoutes.use('/p/:code/*', studentAuth);

async function presentationFor(c: Context<{ Variables: StudentVariables }>): Promise<Presentation> {
  const code = normaliseCode(c.req.param('code') ?? '');
  const p = code ? await findByLiveCode(getDb(), code) : null;
  if (!p) throw new AppError(410, 'PRESENTATION_ENDED', 'This presentation has ended.');
  if (c.get('participant').presentationId !== p.id) {
    throw new AppError(403, 'FORBIDDEN', 'You are not part of this presentation.');
  }
  return p;
}

studentRoutes.get('/p/:code/state', async (c) => {
  const db = getDb();
  const participant = c.get('participant');
  const p = await presentationFor(c);
  await heartbeat(db, participant.id);
  const deck = await deckOf(p);

  // Answers do not bump rev, so the student's own answer count rides along in the ETag.
  // The deck version too: a sync during the lesson does not bump rev either.
  const version = publicDeckVersion(p.secret, deck.version);
  const etag = `"${p.rev}-${await ownAnswerCount(db, p.id, participant.id)}-${version.slice(0, 12)}"`;
  if (c.req.header('If-None-Match') === etag) return c.body(null, 304, { ETag: etag });

  const runs = await runsForPresentation(db, p.id);
  const kinds = deck.slides.map((s) => s.kind);
  const open = runs.find((r) => r.phase === 'open');
  const body: StudentState = {
    rev: p.rev,
    deckVersion: version,
    title: deck.title,
    slideCount: deck.slides.length,
    kinds,
    visible: visibleSlides(kinds, { mode: 'live', maxReached: p.maxReached, runningSlide: runningSlideOf(p, runs), showCurrent: await liveShowCurrent(db, p.courseId) }),
    projectorSlide: p.currentSlide,
    running: open ? { slide: open.slide, phase: 'open' } : null,
    status: 'live',
  };
  c.header('ETag', etag);
  c.header('Cache-Control', 'no-cache');
  return c.json(body);
});

studentRoutes.get('/p/:code/deck-css', async (c) => {
  const p = await presentationFor(c);
  const deck = await deckOf(p);
  // The client passes ?v=<deckVersion>, so a given URL never changes content. The server never reads it.
  return c.body(deck.css, 200, { 'Content-Type': 'text/css; charset=utf-8', 'Cache-Control': 'public, max-age=86400' });
});

/** Public ids of the solution lines, in solution order, for the parsons board. */
function solutionOf(ex: Exercise, seed: number): ExerciseSolution | null {
  switch (ex.type) {
    case 'open':
      return null;
    case 'mc':
      return { type: 'mc', correctIndex: ex.correctIndex };
    case 'text':
      return { type: 'text', accepted: ex.accepted };
    case 'parsons': {
      const lines = parsonsLines(ex, seed);
      const used = new Set<string>();
      const order = ex.solution.map((want) => {
        const hit = lines.find((l) => !used.has(l.id) && l.code === want.code && l.indent === want.indent)!;
        used.add(hit.id);
        return hit.id;
      });
      return { type: 'parsons', order };
    }
  }
}

studentRoutes.get('/p/:code/slides/:i', async (c) => {
  const db = getDb();
  const participant = c.get('participant');
  const p = await presentationFor(c);
  const deck = await deckOf(p);
  const i = Number(c.req.param('i'));
  const slide = Number.isInteger(i) ? deck.slides[i - 1] : undefined;
  if (!slide) throw new AppError(404, 'NOT_FOUND', 'No such slide.');

  const runs = await runsForPresentation(db, p.id);
  const kinds = deck.slides.map((s) => s.kind);
  const ctx = { mode: 'live', maxReached: p.maxReached, runningSlide: runningSlideOf(p, runs), showCurrent: await liveShowCurrent(db, p.courseId) } as const;
  if (!isSlideVisible(kinds, ctx, i)) throw new AppError(403, 'SLIDE_LOCKED', 'This slide is not unlocked yet.');

  const body: StudentSlideResponse = { index: slide.index, kind: slide.kind, html: slide.html };
  if (slide.kind === 'exercise') {
    const run = runs.find((r) => r.slide === i) ?? null;
    const revealed = run?.phase === 'revealed';
    body.exercises = slide.exercises.map((ex) => publicView(ex, exerciseSeed(p.secret, ex.id), publicExerciseId(p.secret, ex.id)));
    body.run = run ? { phase: run.phase } : null;
    if (run) {
      // The verdict stays hidden until the teacher reveals it.
      const own = await ownAnswers(db, run.id, participant.id);
      const openIds = new Set(slide.exercises.filter((ex) => ex.type === 'open').map((ex) => ex.id));
      const publicIds = new Map(slide.exercises.map((ex) => [ex.id, publicExerciseId(p.secret, ex.id)]));
      body.mine = {};
      for (const [exerciseId, a] of own) {
        const key = publicIds.get(exerciseId);
        if (!key) continue; // an answer of an older version of the slide
        // Open answers are never graded: no score or correct flag, not even once revealed.
        body.mine[key] =
          revealed && !openIds.has(exerciseId) ? { payload: a.payload, score: a.score, correct: a.correct } : { payload: a.payload };
      }
      if (revealed) {
        body.solutions = Object.fromEntries(
          slide.exercises.flatMap((ex) => {
            const solution = solutionOf(ex, exerciseSeed(p.secret, ex.id));
            return solution ? [[publicExerciseId(p.secret, ex.id), solution]] : [];
          })
        );
      }
    }
  }
  return c.json(body);
});

studentRoutes.post('/p/:code/answers', async (c) => {
  const db = getDb();
  const participant = c.get('participant');
  const p = await presentationFor(c);
  // Per participant, not per address: a class shares one. 30 a minute is far above any real use.
  if (!hit(`answers:${participant.id}`, 30, 60_000)) {
    throw new AppError(429, 'RATE_LIMITED', 'Too many answers. Please wait a moment.');
  }
  const body = await parseJson(c, answersSchema);
  const open = await findOpenRun(db, p.id);
  if (!open || open.slide !== body.slide) throw new AppError(409, 'NOT_OPEN', 'This exercise is not open for answers.');

  const deck = await deckOf(p);
  // Students only know the public ids; an internal id is as unknown to them as any other string.
  const exercises = new Map((deck.slides[body.slide - 1]?.exercises ?? []).map((ex) => [publicExerciseId(p.secret, ex.id), ex]));
  const seen = new Set<string>();
  const graded = body.answers.map((a) => {
    const ex = exercises.get(a.exerciseId);
    if (!ex) throw new AppError(400, 'VALIDATION', 'exerciseId: does not belong to this slide.');
    if (seen.has(a.exerciseId)) throw new AppError(400, 'VALIDATION', 'exerciseId: answered twice.');
    seen.add(a.exerciseId);
    if (ex.type !== a.payload.type) throw new AppError(400, 'VALIDATION', 'payload: does not match the exercise type.');
    return { exerciseId: ex.id, payload: a.payload, score: grade(ex, a.payload, exerciseSeed(p.secret, ex.id)) };
  });
  const submittedAt = await upsertAnswers(db, open.id, participant.id, graded);
  return c.json({ submittedAt: submittedAt.toISOString() } satisfies SubmitAnswersResponse);
});
