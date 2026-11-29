import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { DeckError, parseDeck } from '../src/lib/decks/parse.js';
import { DeckRepo, setDeckRepo } from '../src/lib/decks/repo.js';
import type {
  OpenAnswersResponse,
  StudentSlideResponse,
  TeacherPresentationState,
} from '../src/lib/api_types.js';
import { endPresentation } from '../src/lib/presentations.js';
import { exerciseSchema, withIds, type OpenExercise } from '../src/lib/exercises.js';
import { aggregate, answerSchema, grade, isCorrect, publicView } from '../src/lib/grading.js';
import {
  COURSE_A,
  TEACHER_EMAIL,
  assignDeck,
  studentSession,
  useCourseRoster,
} from './course_fixtures.js';
import { signedInTeacher, useTestDb, type TestTeacher } from './helpers.js';
import { allKeys, joinAs, studentFor, type TestStudent } from './live_helpers.js';

const fence = (o: unknown) => '```exercise\n' + JSON.stringify(o) + '\n```';
const textEx = { type: 'open', title: 'Research', prompt: 'Find out when to use Lombok.', placeholder: 'Your findings' };
const noneEx = { type: 'open', title: 'Discuss', prompt: 'Discuss with your buddy.', input: 'none' };
const mcEx = { type: 'mc', title: 'Pick', question: 'Q?', options: ['a', 'b'], correctIndex: 1 };

const DECK_MD = [
  '---\nmarp: true\ntitle: Open deck\n---\n\n# Intro',
  fence(textEx) + '\n\n' + fence(mcEx), // slide 2 (+ dashboard 3)
  fence(noneEx), // slide 4 (+ dashboard 5)
].join('\n\n---\n\n');

const parseOpen = (o: unknown) => exerciseSchema.safeParse(o);

describe('open exercise schema', () => {
  it('applies the defaults and accepts both inputs', () => {
    const ok = parseOpen({ type: 'open', title: 'T', prompt: '  Do it  ' });
    expect(ok.success && ok.data).toMatchObject({ type: 'open', prompt: 'Do it', input: 'text' });
    expect(parseOpen(textEx).success).toBe(true);
    expect(parseOpen(noneEx).success).toBe(true);
  });

  it('rejects a missing prompt, unknown input, placeholder with none and an over-long prompt or placeholder', () => {
    expect(parseOpen({ type: 'open', title: 'T' }).success).toBe(false);
    expect(parseOpen({ type: 'open', title: 'T', prompt: '   ' }).success).toBe(false);
    expect(parseOpen({ ...textEx, input: 'voice' }).success).toBe(false);
    expect(parseOpen({ ...noneEx, placeholder: 'x' }).success).toBe(false);
    expect(parseOpen({ ...textEx, prompt: 'x'.repeat(2001) }).success).toBe(false);
    expect(parseOpen({ ...textEx, placeholder: 'x'.repeat(121) }).success).toBe(false);
    expect(parseOpen({ ...textEx, title: '' }).success).toBe(false);
  });

  it('reports deck errors in the usual form', () => {
    const run = (o: unknown) => () =>
      parseDeck({ slug: 'd', markdown: `# A\n\n---\n\n${fence(o)}`, themes: [], assetBase: '/x', version: 'v' });
    expect(run({ type: 'open', title: 'T' })).toThrowError(/^Slide 2, exercise 1: prompt/);
    expect(run({ ...noneEx, placeholder: 'x' })).toThrowError(DeckError);
    expect(run({ ...noneEx, placeholder: 'x' })).toThrowError(/Slide 2, exercise 1: placeholder: only allowed with input "text"/);
  });
});

const [openText, openNone] = withIds([exerciseSchema.parse(textEx), exerciseSchema.parse(noneEx)]) as [OpenExercise, OpenExercise];

describe('open grading', () => {
  it('validates the payload shape and normalises text', () => {
    const parsed = answerSchema.parse({ type: 'open', text: '  line1\r\nline2\r\n ' });
    expect(parsed).toEqual({ type: 'open', text: 'line1\nline2' });
    expect(answerSchema.safeParse({ type: 'open', text: '   ' }).success).toBe(false);
    expect(answerSchema.safeParse({ type: 'open', text: 'x'.repeat(2001) }).success).toBe(false);
    expect(answerSchema.safeParse({ type: 'open', text: 'x'.repeat(2000) }).success).toBe(true);
    expect(answerSchema.safeParse({ type: 'open', done: false }).success).toBe(false);
  });

  it('grades 1 for a payload that matches the input and 400 otherwise', () => {
    expect(grade(openText, { type: 'open', text: 'hi' }, 1)).toBe(1);
    expect(grade(openNone, { type: 'open', done: true }, 1)).toBe(1);
    expect(isCorrect(1)).toBe(true);
    for (const [ex, payload] of [
      [openText, { type: 'open', done: true }],
      [openNone, { type: 'open', text: 'hi' }],
      [openText, { type: 'open' }],
      [openText, { type: 'open', text: 'hi', done: true }],
      [openNone, { type: 'open', done: true, text: 'hi' }],
      [openText, { type: 'mc', choice: 0 }],
    ] as const) {
      expect(() => grade(ex, payload as never, 1)).toThrowError(expect.objectContaining({ status: 400, code: 'VALIDATION' }));
    }
  });

  it('publicView shows prompt, input and placeholder only', () => {
    expect(publicView(openText, 1)).toEqual({
      id: openText.id,
      type: 'open',
      title: 'Research',
      prompt: textEx.prompt,
      input: 'text',
      placeholder: 'Your findings',
    });
    expect(publicView(openNone, 1)).not.toHaveProperty('placeholder');
  });

  it('aggregate holds texts and counts, never names', () => {
    const d = aggregate(openText, [
      { payload: { type: 'open', text: 'first' }, score: 1 },
      { payload: { type: 'open', text: 'second' }, score: 1 },
    ]);
    expect(d).toEqual({ kind: 'open', input: 'text', count: 2, texts: ['first', 'second'] });
    expect(allKeys(d)).toEqual(new Set(['kind', 'input', 'count', 'texts']));
    expect(aggregate(openNone, [{ payload: { type: 'open', done: true }, score: 1 }])).toEqual({
      kind: 'open',
      input: 'none',
      count: 1,
      texts: [],
    });
    expect(aggregate(openText, [])).toEqual({ kind: 'open', input: 'text', count: 0, texts: [] });
  });
});

// ---- HTTP ----
const t = useTestDb();
let root: string;
let cleanup: () => void;
let teacher: TestTeacher;
let other: TestTeacher;
let courseTeacher: TestTeacher;

beforeAll(async () => {
  root = mkdtempSync(path.join(tmpdir(), 'open-'));
  mkdirSync(path.join(root, 'decks/open'), { recursive: true });
  writeFileSync(path.join(root, 'decks/open/deck.md'), DECK_MD);
  setDeckRepo(new DeckRepo(root));
  cleanup = await useCourseRoster();
  const db = t.current().db;
  teacher = await signedInTeacher(db, 'open-a@example.com', 'A');
  other = await signedInTeacher(db, 'open-b@example.com', 'B');
  courseTeacher = await signedInTeacher(db, TEACHER_EMAIL, 'C');
});
afterAll(() => {
  cleanup();
  setDeckRepo(null);
  rmSync(root, { recursive: true, force: true });
});

async function start(who: TestTeacher, names: string[]) {
  const res = await who.call('POST', '/api/teacher/presentations', { deck: 'open' });
  expect(res.status).toBe(201);
  const { id, liveCode } = (await res.json()) as { id: number; liveCode: string };
  const base = `/api/teacher/presentations/${id}`;
  const students: TestStudent[] = [];
  for (const n of names) students.push(await joinAs(liveCode, n));
  const post = async (p: string, body: unknown = {}) => who.call('POST', `${base}${p}`, body);
  return { id, liveCode, base, students, post };
}

async function exerciseIds(s: TestStudent, slide: number) {
  const body = (await (await s.get(`/slides/${slide}`)).json()) as StudentSlideResponse;
  return body.exercises!;
}

describe('open exercises over HTTP', () => {
  it('keeps names off the distribution, never reveals correctness and never leaks others to students', async () => {
    const p = await start(teacher, ['Anna Huber', 'Ben Bauer', 'Cara Czerny']);
    const [anna, ben] = p.students as [TestStudent, TestStudent];
    await p.post('/goto', { slide: 2 });
    expect((await p.post('/exercise/start', { slide: 2 })).status).toBe(200);
    const [open, mc] = await exerciseIds(anna, 2);
    expect(open).toMatchObject({ type: 'open', input: 'text', placeholder: 'Your findings' });
    expect(allKeys(await exerciseIds(anna, 2))).not.toContain('correctIndex');

    const submit = (s: TestStudent, text: string) =>
      s.call('POST', '/answers', {
        slide: 2,
        answers: [
          { exerciseId: open!.id, payload: { type: 'open', text } },
          { exerciseId: mc!.id, payload: { type: 'mc', choice: 1 } },
        ],
      });
    expect((await submit(anna, 'SECRET-ANNA')).status).toBe(200);
    expect((await submit(ben, 'ben says\r\nhi')).status).toBe(200);
    expect((await submit(anna, 'SECRET-ANNA v2')).status).toBe(200); // resubmit replaces

    // Payload not matching the input, or a mismatched type, is a 400.
    for (const payload of [{ type: 'open', done: true }, { type: 'open' }, { type: 'open', text: '' }, { type: 'mc', choice: 0 }]) {
      const bad = await anna.call('POST', '/answers', { slide: 2, answers: [{ exerciseId: open!.id, payload }] });
      expect(bad.status).toBe(400);
    }

    // In every phase a student sees only their own answer, and never a verdict on it.
    for (const phase of ['open', 'closed', 'revealed'] as const) {
      if (phase === 'closed') expect((await p.post('/exercise/close', { slide: 2 })).status).toBe(200);
      if (phase === 'revealed') expect((await p.post('/exercise/reveal', { slide: 2 })).status).toBe(200);
      const text = await (await ben.get('/slides/2')).text();
      expect(text).not.toContain('SECRET-ANNA');
      const body = JSON.parse(text) as StudentSlideResponse;
      expect(body.mine![open!.id]!.payload).toEqual({ type: 'open', text: 'ben says\nhi' });
      if (phase === 'revealed') {
        expect(body.mine![open!.id]).not.toHaveProperty('score');
        expect(body.mine![open!.id]).not.toHaveProperty('correct');
        expect(body.mine![mc!.id]).toMatchObject({ score: 1, correct: true });
        expect(Object.keys(body.solutions!)).toEqual([mc!.id]);
      } else {
        expect(body).not.toHaveProperty('solutions');
      }
    }

    // Teacher state: the open distribution has texts only, no names.
    const state = (await (await teacher.call('GET', p.base)).json()) as TeacherPresentationState;
    const dist = state.runs[0]!.exercises[0]!.distribution;
    expect(dist).toEqual({ kind: 'open', input: 'text', count: 2, texts: ['SECRET-ANNA v2', 'ben says\nhi'] });
    const raw = JSON.stringify(state.runs);
    expect(raw).not.toContain('Cara');
    expect(allKeys(dist)).toEqual(new Set(['kind', 'input', 'count', 'texts']));
  });

  it('refuses to reveal a slide with only open exercises, but reveals mixed slides', async () => {
    const p = await start(teacher, ['Anna']);
    await p.post('/goto', { slide: 4 });
    expect((await p.post('/exercise/start', { slide: 4 })).status).toBe(200);
    expect((await p.post('/exercise/close', { slide: 4 })).status).toBe(200);
    const res = await p.post('/exercise/reveal', { slide: 4 });
    expect(res.status).toBe(409);
    expect(await res.json()).toMatchObject({ error: 'NOTHING_TO_REVEAL' });
    const state = (await (await teacher.call('GET', p.base)).json()) as TeacherPresentationState;
    expect(state.runs[0]!.phase).toBe('closed');
  });

  it('lists answers with names for the presenter, newest first, with missing names and a slide filter', async () => {
    const p = await start(teacher, ['Anna Huber', 'Ben Bauer', 'Cara Czerny']);
    const [anna, ben, cara] = p.students as [TestStudent, TestStudent, TestStudent];
    await p.post('/goto', { slide: 2 });
    await p.post('/exercise/start', { slide: 2 });
    const [open] = await exerciseIds(anna, 2);
    const answer = (s: TestStudent, text: string) =>
      s.call('POST', '/answers', { slide: 2, answers: [{ exerciseId: open!.id, payload: { type: 'open', text } }] });
    await answer(anna, 'A1');
    await new Promise((r) => setTimeout(r, 1100)); // submitted_at has second resolution
    await answer(ben, 'B1');
    void cara;

    const res = await teacher.call('GET', `${p.base}/open-answers?slide=2`);
    expect(res.status).toBe(200);
    const body = (await res.json()) as OpenAnswersResponse;
    expect(body.exercises).toHaveLength(1);
    expect(body.exercises[0]).toMatchObject({
      slide: 2,
      exerciseId: open!.id,
      title: 'Research',
      prompt: textEx.prompt,
      input: 'text',
      missing: ['Cara Czerny'],
    });
    expect(body.exercises[0]!.answers.map((a) => [a.name, a.text])).toEqual([
      ['Ben Bauer', 'B1'],
      ['Anna Huber', 'A1'],
    ]);

    // Without slide: all open exercises of started slides; slide 4 was never started.
    const all = (await (await teacher.call('GET', `${p.base}/open-answers`)).json()) as OpenAnswersResponse;
    expect(all.exercises.map((e) => e.slide)).toEqual([2]);
    // A slide without open exercises, and bad values.
    expect(((await (await teacher.call('GET', `${p.base}/open-answers?slide=1`)).json()) as OpenAnswersResponse).exercises).toEqual([]);
    expect((await teacher.call('GET', `${p.base}/open-answers?slide=abc`)).status).toBe(400);

    // 'none' exercises list "done" answers.
    await p.post('/exercise/close', { slide: 2 });
    await p.post('/goto', { slide: 4 });
    await p.post('/exercise/start', { slide: 4 });
    const [none] = await exerciseIds(anna, 4);
    await anna.call('POST', '/answers', { slide: 4, answers: [{ exerciseId: none!.id, payload: { type: 'open', done: true } }] });
    const d = (await (await teacher.call('GET', `${p.base}/open-answers?slide=4`)).json()) as OpenAnswersResponse;
    expect(d.exercises[0]).toMatchObject({ input: 'none', missing: ['Ben Bauer', 'Cara Czerny'] });
    expect(d.exercises[0]!.answers).toMatchObject([{ name: 'Anna Huber', done: true }]);
    expect(d.exercises[0]!.answers[0]).not.toHaveProperty('text');
    const dist = ((await (await teacher.call('GET', p.base)).json()) as TeacherPresentationState).runs.find((r) => r.slide === 4);
    expect(dist).toBeDefined();
  });

  it('is teacher-only and 404 for foreign teachers, students and anonymous callers', async () => {
    const p = await start(teacher, ['Anna']);
    for (const suffix of ['/open-answers', '/open-answers.csv']) {
      expect((await other.call('GET', `${p.base}${suffix}`)).status).toBe(404);
      expect((await app_unauth(`${p.base}${suffix}`)).status).toBe(401);
      expect((await p.students[0]!.call('GET', suffix)).status).toBe(404); // no such student route
    }
    expect((await teacher.call('GET', `${p.base}/open-answers.csv`)).status).toBe(200);
    expect((await teacher.call('GET', `/api/teacher/presentations/999999/open-answers`)).status).toBe(404);
  });

  it('serves a CSV with BOM, CRLF, semicolons, quoting and formula protection', async () => {
    const p = await start(teacher, ['Anna "A" Huber', 'Ben Bauer']);
    const [anna, ben] = p.students as [TestStudent, TestStudent];
    await p.post('/goto', { slide: 2 });
    await p.post('/exercise/start', { slide: 2 });
    const [open] = await exerciseIds(anna, 2);
    const answer = (s: TestStudent, text: string) =>
      s.call('POST', '/answers', { slide: 2, answers: [{ exerciseId: open!.id, payload: { type: 'open', text } }] });
    await answer(anna, 'one; two\nthree "q"');
    await answer(ben, '=1+1');
    const res = await teacher.call('GET', `${p.base}/open-answers.csv`);
    expect(res.status).toBe(200);
    expect(res.headers.get('content-type')).toContain('text/csv');
    expect(res.headers.get('content-disposition')).toBe('attachment; filename="open open answers.csv"');
    const csv = Buffer.from(await res.arrayBuffer()).toString('utf8');
    expect(csv.startsWith('\uFEFFname;exercise;answer;submittedAt\r\n')).toBe(true);
    expect(csv.endsWith('\r\n')).toBe(true);
    const rows = csv.slice(1).split('\r\n');
    expect(rows[1]).toMatch(/^"Anna ""A"" Huber";Research;"one; two\nthree ""q""";\d{4}-\d\d-\d\dT/);
    expect(rows[2]).toMatch(/^Ben Bauer;Research;'=1\+1;/);
  });
});

describe('open answers for course presentations', () => {
  it('stays available to the course teachers after the lesson and is 404 for other teachers', async () => {
    const db = t.current().db;
    await db`DELETE FROM presentations`;
    await db`DELETE FROM course_decks`;
    await assignDeck(db, COURSE_A, 'open', 1, 0);
    const anna = await studentSession(db, 'anna@example.org');
    const started = await courseTeacher.call('POST', `/api/courses/${COURSE_A}/presentations`, { slug: 'open' });
    expect(started.status).toBe(201);
    const { id } = (await started.json()) as { id: number };
    const joined = (await (await anna.call('POST', `/api/student/courses/${COURSE_A}/live/join`)).json()) as {
      code: string;
      token: string;
    };
    const s = studentFor(joined.code, joined.token);
    const base = `/api/teacher/presentations/${id}`;
    await courseTeacher.call('POST', `${base}/goto`, { slide: 2 });
    await courseTeacher.call('POST', `${base}/exercise/start`, { slide: 2 });
    const [open] = await exerciseIds(s, 2);
    await s.call('POST', '/answers', { slide: 2, answers: [{ exerciseId: open!.id, payload: { type: 'open', text: 'course answer' } }] });
    await courseTeacher.call('POST', `${base}/exercise/close`, { slide: 2 });

    expect((await other.call('GET', `${base}/open-answers`)).status).toBe(404);
    expect((await other.call('GET', `${base}/open-answers.csv`)).status).toBe(404);

    expect(await endPresentation(db, id)).toBe(true);
    // Ended: the regular presentation routes are gone, open answers are not.
    expect((await courseTeacher.call('GET', base)).status).toBe(404);
    const res = await courseTeacher.call('GET', `${base}/open-answers`);
    expect(res.status).toBe(200);
    const body = (await res.json()) as OpenAnswersResponse;
    expect(body.exercises[0]!.answers).toMatchObject([{ name: 'Anna Aigner', text: 'course answer' }]);
    expect((await courseTeacher.call('GET', `${base}/open-answers.csv`)).status).toBe(200);
    expect((await other.call('GET', `${base}/open-answers`)).status).toBe(404);
    expect((await teacher.call('GET', `${base}/open-answers`)).status).toBe(404);

    // The participation tab only links lessons that have open answers.
    const part = (await (await courseTeacher.call('GET', `/api/courses/${COURSE_A}/participation`)).json()) as {
      lessons: { presentationId: number; openAnswers: number }[];
    };
    expect(part.lessons.find((l) => l.presentationId === id)).toMatchObject({ openAnswers: 1 });
  });
});

async function app_unauth(p: string): Promise<Response> {
  const { app } = await import('../src/app.js');
  return app.request(p);
}
