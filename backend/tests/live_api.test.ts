import { beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { app } from '../src/app.js';
import type { RenderedDeck } from '../src/lib/decks/parse.js';
import type {
  StudentSlideResponse,
  StudentState,
  TeacherDeckResponse,
  TeacherPresentationState,
} from '../src/lib/api_types.js';
import { resetRateLimits } from '../src/lib/rate_limit.js';
import { useTestDb, type TestTeacher } from './helpers.js';
import {
  PILOT,
  allKeys,
  correctPayload,
  joinAs,
  newTeacher,
  publicIdFor,
  publicVersionFor,
  startPresentation,
  studentFor,
  sharePilot,
  usePilotDeck,
  wrongPayload,
  type TestStudent,
} from './live_helpers.js';

const t = useTestDb();
let deck: RenderedDeck;
let teacher: TestTeacher;
let other: TestTeacher;
let exerciseSlides: number[];

beforeAll(async () => {
  deck = await usePilotDeck();
  teacher = await newTeacher(t.current().db, 'live-a@example.com');
  other = await newTeacher(t.current().db, 'live-b@example.com');
  await sharePilot(teacher, other);
  exerciseSlides = deck.slides.filter((s) => s.kind === 'exercise').map((s) => s.index);
});

beforeEach(() => resetRateLimits());

interface Live {
  id: number;
  code: string;
  base: string;
  student: TestStudent;
  goto: (slide: number) => Promise<TeacherPresentationState>;
  state: () => Promise<TeacherPresentationState>;
  post: (path: string, body?: unknown) => Promise<Response>;
  visible: () => Promise<number[]>;
  /** The id a student sees for an exercise. */
  pub: (internalId: string) => Promise<string>;
}

async function live(name = 'Anna Huber'): Promise<Live> {
  const { id, liveCode } = await startPresentation(teacher);
  const base = `/api/teacher/presentations/${id}`;
  const student = await joinAs(liveCode, name);
  const post = (p: string, body?: unknown) => teacher.call('POST', `${base}${p}`, body ?? {});
  return {
    id,
    code: liveCode,
    base,
    student,
    post,
    goto: async (slide) => {
      const res = await post('/goto', { slide });
      expect(res.status).toBe(200);
      return (await res.json()) as TeacherPresentationState;
    },
    state: async () => (await teacher.call('GET', base)).json() as Promise<TeacherPresentationState>,
    pub: (internalId) => publicIdFor(t.current().db, id, internalId),
    visible: async () => ((await (await student.get('/state')).json()) as StudentState).visible,
  };
}

const range = (from: number, to: number) => Array.from({ length: to - from + 1 }, (_, i) => from + i);

describe('create and teacher reads', () => {
  it('404s for an unknown deck and returns id and liveCode otherwise', async () => {
    const bad = await teacher.call('POST', '/api/teacher/presentations', { deck: 'nope' });
    expect(bad.status).toBe(404);
    expect(await bad.json()).toMatchObject({ error: 'DECK_NOT_FOUND' });
    const ok = await teacher.call('POST', '/api/teacher/presentations', { deck: PILOT });
    expect(ok.status).toBe(201);
    expect(await ok.json()).toEqual({ id: expect.any(Number), liveCode: expect.stringMatching(/^[A-Z0-9]{6}$/) });
  });

  it('needs a signed-in teacher', async () => {
    const res = await app.request('/api/teacher/presentations', { method: 'POST' });
    expect(res.status).toBe(401);
  });

  it('serves the deck with solutions and ETag = version', async () => {
    const { id } = await startPresentation(teacher);
    const res = await teacher.call('GET', `/api/teacher/presentations/${id}/deck`);
    expect(res.status).toBe(200);
    expect(res.headers.get('ETag')).toBe(`"${deck.version}"`);
    const body = (await res.json()) as TeacherDeckResponse;
    expect(body.slides).toHaveLength(deck.slides.length);
    expect(body.slides.find((s) => s.kind === 'exercise')!.exercises.length).toBeGreaterThan(0);
    expect(allKeys(body)).toContain('correctIndex');

    const res2 = await app.request(`/api/teacher/presentations/${id}/deck`, {
      headers: { Authorization: `Bearer ${teacher.token}`, 'If-None-Match': `"${deck.version}"` },
    });
    expect(res2.status).toBe(304);
  });

  it('reports the presentation state with participants and initials', async () => {
    const l = await live('Anna Huber');
    const s = await l.state();
    expect(s).toMatchObject({
      id: l.id,
      deckSlug: PILOT,
      title: deck.title,
      liveCode: l.code,
      currentSlide: 1,
      maxReached: 1,
      deckVersion: deck.version,
      slideCount: deck.slides.length,
      studentVisible: [1],
      runs: [],
    });
    expect(Date.now() - new Date(s.startedAt).getTime()).toBeLessThan(60_000);
    expect(new Date(s.startedAt).toISOString()).toBe(s.startedAt);
    expect(s.participants).toMatchObject([{ name: 'Anna Huber', initials: 'AH', online: true, kicked: false }]);
  });
});

describe('visibility (spec criteria 2 and 3)', () => {
  it('slide 1 is visible from the start and nothing else', async () => {
    const l = await live();
    expect(await l.visible()).toEqual([1]);
    expect((await l.student.get('/slides/1')).status).toBe(200);
    const locked = await l.student.get('/slides/2');
    expect(locked.status).toBe(403);
    expect(await locked.json()).toMatchObject({ error: 'SLIDE_LOCKED' });
  });

  it('teacher on 7: student gets 1-6 and 403 for 7 and beyond', async () => {
    const l = await live();
    const s = await l.goto(7);
    expect(s.studentVisible).toEqual(range(1, 6));
    for (const i of range(1, 6)) {
      const res = await l.student.get(`/slides/${i}`);
      expect(res.status).toBe(200);
      const body = (await res.json()) as StudentSlideResponse;
      expect(body.index).toBe(i);
      expect(body.html).not.toBe('');
    }
    for (const i of [7, 8, 20]) expect((await l.student.get(`/slides/${i}`)).status).toBe(403);
    expect(await l.visible()).toEqual(range(1, 6));
  });

  it('going back keeps earlier slides unlocked and never unlocks the current one', async () => {
    const l = await live();
    await l.goto(7);
    const back = await l.goto(3);
    expect(back).toMatchObject({ currentSlide: 3, maxReached: 7 });
    expect(await l.visible()).toEqual(range(1, 6));
    const st = (await (await l.student.get('/state')).json()) as StudentState;
    expect(st.projectorSlide).toBe(3);
    await l.goto(7);
    const st7 = (await (await l.student.get('/state')).json()) as StudentState;
    expect(st7.projectorSlide).toBe(7);
    expect(st7.visible).not.toContain(7);
  });

  it('jumping to the last slide unlocks the skipped slides and the last one, but never dashboards', async () => {
    const l = await live();
    await l.goto(deck.slides.length);
    const visible = await l.visible();
    expect(visible).toEqual(range(1, deck.slides.length).filter((i) => deck.slides[i - 1]!.kind !== 'dashboard'));
    for (const d of deck.slides.filter((s) => s.kind === 'dashboard')) {
      expect((await l.student.get(`/slides/${d.index}`)).status).toBe(403);
    }
  });

  it('rejects goto outside 1..slideCount', async () => {
    const l = await live();
    for (const slide of [0, -1, deck.slides.length + 1]) {
      expect((await l.post('/goto', { slide })).status).toBe(400);
    }
    expect((await l.post('/goto', { slide: 'x' })).status).toBe(400);
  });
});

describe('exercise runs (spec criterion 4)', () => {
  it('start needs an exercise slide and the teacher being on it', async () => {
    const l = await live();
    const [first] = exerciseSlides as [number];
    const notExercise = await l.post('/exercise/start', { slide: 2 });
    expect(notExercise.status).toBe(400);
    expect(await notExercise.json()).toMatchObject({ error: 'NOT_AN_EXERCISE' });
    expect((await l.post('/exercise/start', { slide: 9999 })).status).toBe(400);
    const away = await l.post('/exercise/start', { slide: first });
    expect(away.status).toBe(409);
    expect(await away.json()).toMatchObject({ error: 'NOT_ON_SLIDE' });
  });

  it('runs open -> answer -> close -> reveal with the right visibility at every phase', async () => {
    const l = await live();
    const slide = exerciseSlides[0]!;
    const exercises = deck.slides[slide - 1]!.exercises;
    await l.goto(slide);

    // Before the start the current slide is locked for students.
    expect((await l.student.get(`/slides/${slide}`)).status).toBe(403);

    const started = await l.post('/exercise/start', { slide });
    expect(started.status).toBe(200);
    const startedBody = (await started.json()) as TeacherPresentationState;
    expect(startedBody.runs).toMatchObject([{ slide, phase: 'open', answeredBy: 0 }]);
    expect(startedBody.studentVisible).toContain(slide);

    // Students are pulled onto the running slide.
    const state = (await (await l.student.get('/state')).json()) as StudentState;
    expect(state.running).toEqual({ slide, phase: 'open' });
    expect(state.visible).toContain(slide);

    const slideRes = await l.student.get(`/slides/${slide}`);
    expect(slideRes.status).toBe(200);
    const open = (await slideRes.json()) as StudentSlideResponse;
    expect(open.kind).toBe('exercise');
    expect(open.run).toEqual({ phase: 'open' });
    expect(open.exercises!.map((e) => e.id)).toEqual(await Promise.all(exercises.map((e) => l.pub(e.id))));
    expect(open.solutions).toBeUndefined();

    // Only one exercise may be answered wrongly; the rest correctly, so the aggregate has both.
    const payloads = exercises.map((ex, k) => ({
      exerciseId: open.exercises![k]!.id,
      payload: k === 0 ? wrongPayload(ex) : correctPayload(ex, open.exercises![k]!),
    }));

    // Validation: wrong slide, foreign exercise, mismatching type.
    expect((await l.student.call('POST', '/answers', { slide: slide + 1, answers: payloads })).status).toBe(409);
    const foreign = await l.student.call('POST', '/answers', {
      slide,
      answers: [{ exerciseId: 'nope', payload: payloads[0]!.payload }],
    });
    expect(foreign.status).toBe(400);
    const otherType = exercises[0]!.type === 'mc' ? { type: 'text', answer: 'x' } : { type: 'mc', choice: 0 };
    expect(
      (await l.student.call('POST', '/answers', { slide, answers: [{ exerciseId: payloads[0]!.exerciseId, payload: otherType }] })).status
    ).toBe(400);
    expect(
      (await l.student.call('POST', '/answers', { slide, answers: [payloads[0], payloads[0]] })).status
    ).toBe(400);

    const etagBefore = (await l.student.get('/state')).headers.get('ETag');
    const submit = await l.student.call('POST', '/answers', { slide, answers: payloads });
    expect(submit.status).toBe(200);
    expect(await submit.json()).toEqual({ submittedAt: expect.any(String) });
    // The student's own answer changes the state ETag even though rev did not move.
    expect((await l.student.get('/state')).headers.get('ETag')).not.toBe(etagBefore);

    // Open: teacher sees counts, no distribution; the student sees no verdict.
    const teacherOpen = await l.state();
    expect(teacherOpen.runs[0]).toMatchObject({ phase: 'open', answeredBy: 1 });
    expect(teacherOpen.runs[0]!.exercises.map((e) => e.answered)).toEqual(exercises.map(() => 1));
    expect(teacherOpen.runs[0]!.exercises.every((e) => e.distribution === undefined)).toBe(true);
    const mineOpen = ((await (await l.student.get(`/slides/${slide}`)).json()) as StudentSlideResponse).mine!;
    expect(Object.keys(mineOpen)).toHaveLength(exercises.length);
    expect(Object.values(mineOpen).every((m) => m.score === undefined && m.correct === undefined)).toBe(true);

    // Closed: no more answers; aggregates without correct flags; slide stays visible.
    const closed = await l.post('/exercise/close', { slide });
    expect(closed.status).toBe(200);
    const late = await l.student.call('POST', '/answers', { slide, answers: payloads });
    expect(late.status).toBe(409);
    expect(await late.json()).toMatchObject({ error: 'NOT_OPEN' });
    const teacherClosed = await l.state();
    expect(teacherClosed.runs[0]!.exercises.every((e) => e.distribution !== undefined)).toBe(true);
    expect(allKeys(teacherClosed.runs)).not.toContain('correct');
    const closedSlide = await l.student.get(`/slides/${slide}`);
    expect(closedSlide.status).toBe(200);
    const closedBody = (await closedSlide.json()) as StudentSlideResponse;
    expect(closedBody.run).toEqual({ phase: 'closed' });
    expect(closedBody.solutions).toBeUndefined();
    expect(Object.values(closedBody.mine!).every((m) => m.score === undefined)).toBe(true);
    expect(((await (await l.student.get('/state')).json()) as StudentState).running).toBeNull();

    // Revealed: correct flags for the teacher, verdict and solution for the student.
    expect((await l.post('/exercise/reveal', { slide })).status).toBe(200);
    const teacherRevealed = await l.state();
    expect(allKeys(teacherRevealed.runs)).toContain('correct');
    const revealed = (await (await l.student.get(`/slides/${slide}`)).json()) as StudentSlideResponse;
    expect(revealed.run).toEqual({ phase: 'revealed' });
    expect(Object.keys(revealed.solutions!).sort()).toEqual(open.exercises!.map((e) => e.id).sort());
    const mine = revealed.mine!;
    expect(mine[payloads[0]!.exerciseId]).toMatchObject({ correct: false, score: expect.any(Number) });
    for (const p of payloads.slice(1)) expect(mine[p.exerciseId]).toMatchObject({ correct: true, score: 1 });
  });

  it('never sends solution keys to a student before the reveal', async () => {
    const l = await live();
    const slide = exerciseSlides[0]!;
    const forbidden = ['correctIndex', 'accepted', 'solution', 'solutions', 'redHerrings', 'correct'];
    const scan = async (label: string) => {
      const res = await l.student.get(`/slides/${slide}`);
      expect(res.status, label).toBe(200);
      const keys = allKeys(await res.json());
      for (const k of forbidden) expect(keys.has(k), `${label}: ${k}`).toBe(false);
    };

    await l.goto(slide + 2); // slide unlocked by jumping past it, never started
    await scan('not started');
    await l.goto(slide);
    await l.post('/exercise/start', { slide });
    await scan('open');
    await l.student.call('POST', '/answers', {
      slide,
      answers: await Promise.all(
        deck.slides[slide - 1]!.exercises.map(async (ex) => ({ exerciseId: await l.pub(ex.id), payload: wrongPayload(ex) }))
      ),
    });
    await scan('open, answered');
    await l.post('/exercise/close', { slide });
    await scan('closed');
    await l.post('/exercise/reveal', { slide });
    const keys = allKeys(await (await l.student.get(`/slides/${slide}`)).json());
    expect(keys.has('solutions')).toBe(true);
  });

  it('keeps one open run at a time and does not restart a slide', async () => {
    const l = await live();
    const [a, b] = exerciseSlides as [number, number];
    await l.goto(a);
    expect((await l.post('/exercise/start', { slide: a })).status).toBe(200);
    await l.goto(b);
    const second = await l.post('/exercise/start', { slide: b });
    expect(second.status).toBe(409);
    expect(await second.json()).toMatchObject({ error: 'RUN_ACTIVE' });
    expect((await l.post('/exercise/reveal', { slide: a })).status).toBe(409);
    expect((await l.post('/exercise/close', { slide: a })).status).toBe(200);
    expect((await l.post('/exercise/start', { slide: a })).status).toBe(409);
  });

  it('only counts distinct participants in answeredBy', async () => {
    const l = await live('One');
    const two = await joinAs(l.code, 'Two');
    const slide = exerciseSlides[0]!;
    await l.goto(slide);
    await l.post('/exercise/start', { slide });
    const ex = deck.slides[slide - 1]!.exercises;
    for (const s of [l.student, two]) {
      const pub = ((await (await s.get(`/slides/${slide}`)).json()) as StudentSlideResponse).exercises!;
      const answers = ex.map((e, k) => ({ exerciseId: pub[k]!.id, payload: correctPayload(e, pub[k]!) }));
      expect((await s.call('POST', '/answers', { slide, answers })).status).toBe(200);
      // Re-submitting replaces rather than adds.
      expect((await s.call('POST', '/answers', { slide, answers })).status).toBe(200);
    }
    const s = await l.state();
    expect(s.runs[0]).toMatchObject({ answeredBy: 2 });
    expect(s.runs[0]!.exercises.map((e) => e.answered)).toEqual(ex.map(() => 2));
  });
});

describe('student state ETag', () => {
  it('answers 304 for an unchanged state and a new ETag after goto', async () => {
    const l = await live();
    const first = await l.student.get('/state');
    const etag = first.headers.get('ETag')!;
    expect(etag).toMatch(/^"\d+-0-/);
    const again = await l.student.get('/state', { 'If-None-Match': etag });
    expect(again.status).toBe(304);
    await l.goto(2);
    const after = await l.student.get('/state', { 'If-None-Match': etag });
    expect(after.status).toBe(200);
    expect(after.headers.get('ETag')).not.toBe(etag);
  });

  it('works as the presence heartbeat even on 304', async () => {
    const l = await live();
    const etag = (await l.student.get('/state')).headers.get('ETag')!;
    const before = (await l.state()).participants[0]!.lastSeenAt;
    await new Promise((r) => setTimeout(r, 1100));
    expect((await l.student.get('/state', { 'If-None-Match': etag })).status).toBe(304);
    expect((await l.state()).participants[0]!.lastSeenAt > before).toBe(true);
  });
});

describe('student access control', () => {
  it('rejects missing tokens, unknown tokens and other presentations', async () => {
    const a = await live();
    const b = await live();
    expect((await app.request(`/api/student/p/${a.code}/state`)).status).toBe(401);
    const unknown = await studentFor(a.code, 'not-a-real-token').get('/state');
    expect(unknown.status).toBe(410);
    expect(await unknown.json()).toMatchObject({ error: 'PRESENTATION_ENDED' });
    const crossed = await studentFor(b.code, a.student.token).get('/state');
    expect(crossed.status).toBe(403);
    expect((await studentFor(b.code, a.student.token).get('/slides/1')).status).toBe(403);
  });

  it('kicks a participant', async () => {
    const l = await live();
    const pid = (await l.state()).participants[0]!.id;
    expect((await l.student.get('/state')).status).toBe(200);
    expect((await l.post(`/participants/${pid}/kick`)).status).toBe(200);
    const res = await l.student.get('/state');
    expect(res.status).toBe(403);
    expect(await res.json()).toMatchObject({ error: 'KICKED' });
    expect((await l.state()).participants[0]).toMatchObject({ kicked: true, online: false });
    expect((await l.post('/participants/999999/kick')).status).toBe(404);
  });

  it('serves the deck css cacheable', async () => {
    const l = await live();
    const res = await l.student.get(`/deck-css?v=${await publicVersionFor(t.current().db, l.id, deck.version)}`);
    expect(res.status).toBe(200);
    expect(res.headers.get('Content-Type')).toContain('text/css');
    expect(res.headers.get('Cache-Control')).toBe('public, max-age=86400');
    expect(await res.text()).toBe(deck.css);
  });
});

describe('ownership', () => {
  it('another teacher gets 404 everywhere', async () => {
    const l = await live();
    const calls: [string, string, unknown?][] = [
      ['GET', ''],
      ['GET', '/deck'],
      ['POST', '/goto', { slide: 2 }],
      ['POST', '/exercise/start', { slide: exerciseSlides[0] }],
      ['POST', '/exercise/close', { slide: exerciseSlides[0] }],
      ['POST', '/exercise/reveal', { slide: exerciseSlides[0] }],
      ['POST', '/participants/1/kick'],
      ['POST', '/end', { review: 'none' }],
    ];
    for (const [method, path, body] of calls) {
      const res = await other.call(method, `${l.base}${path}`, body);
      expect(res.status, `${method} ${path}`).toBe(404);
    }
    // And nothing happened.
    expect((await l.state()).currentSlide).toBe(1);
  });
});

describe('lookup and join', () => {
  it('looks up a live code, tolerating case and separators', async () => {
    const { liveCode } = await startPresentation(teacher);
    const typed = `${liveCode.slice(0, 3)}-${liveCode.slice(3)}`.toLowerCase();
    const res = await app.request('/api/student/lookup', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ code: typed }),
    });
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ kind: 'live', title: deck.title });
  });

  it('answers 404 CODE_NOT_FOUND and rate-limits only failures', async () => {
    const lookup = (code: string, ip = '203.0.113.1') =>
      app.request('/api/student/lookup', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'X-Forwarded-For': ip },
        body: JSON.stringify({ code }),
      });
    const { liveCode } = await startPresentation(teacher);
    const miss = await lookup('ZZZZZZ');
    expect(miss.status).toBe(404);
    expect(await miss.json()).toMatchObject({ error: 'CODE_NOT_FOUND' });
    for (let i = 0; i < 299; i++) await lookup('ZZZZZZ');
    expect((await lookup('ZZZZZZ')).status).toBe(429);
    // Even the right code is refused from the guessing address, but other addresses are fine.
    expect((await lookup(liveCode)).status).toBe(429);
    expect((await lookup(liveCode, '203.0.113.2')).status).toBe(200);
  });

  it('joins with a trimmed name and returns token and initials', async () => {
    const { liveCode } = await startPresentation(teacher);
    const post = (body: unknown) =>
      app.request('/api/student/join', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
    const ok = await post({ code: liveCode, name: '  max   muster ' });
    expect(ok.status).toBe(201);
    expect(await ok.json()).toEqual({ token: expect.any(String), name: 'max muster', initials: 'MM' });
    expect((await post({ code: liveCode, name: '   ' })).status).toBe(400);
    expect((await post({ code: liveCode, name: 'x'.repeat(61) })).status).toBe(400);
    expect((await post({ code: 'ZZZZZZ', name: 'A' })).status).toBe(404);
  });
});
