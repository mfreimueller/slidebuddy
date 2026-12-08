import { createHash } from 'node:crypto';
import { beforeAll, describe, expect, it } from 'vitest';
import type { StudentSlideResponse, StudentState, TeacherDeckResponse, TeacherPresentationState } from '../src/lib/api_types.js';
import { upsertAnswer } from '../src/lib/answers.js';
import type { Exercise, ParsonsExercise } from '../src/lib/exercises.js';
import { findPresentationById } from '../src/lib/presentations.js';
import { exerciseSeed, publicDeckVersion, publicExerciseId } from '../src/lib/public_ids.js';
import { shuffled } from '../src/lib/shuffle.js';
import { ownDecks, seedDeck } from './deck_fixtures.js';
import { signedInTeacher, useTestDb, type TestTeacher } from './helpers.js';
import { joinAs, type TestStudent } from './live_helpers.js';

// docs/spec-security-hardening.md §5: what students see of ids, shuffles and versions is keyed per presentation.

const t = useTestDb();
const fence = (o: unknown) => '```exercise\n' + JSON.stringify(o) + '\n```';
const LINES = Array.from({ length: 16 }, (_, i) => ({ code: `step_${i}(value_${i * 7})`, indent: i % 3 }));
const mcEx = { type: 'mc', title: 'Pick', question: 'Which one?', options: ['alpha', 'beta', 'gamma', 'delta'], correctIndex: 2 };
const textEx = { type: 'text', title: 'Say', prompt: 'Name it.', accepted: ['secret word'] };
const parsonsEx = {
  type: 'parsons',
  title: 'Order',
  description: 'Put the lines in order.',
  solution: LINES,
  redHerrings: [{ code: 'herring_a()', indent: 0 }, { code: 'herring_b()', indent: 1 }],
};
const openEx = { type: 'open', title: 'Think', prompt: 'Write something.' };
const SLUG = 'ids-deck';
const MD = ['---\nmarp: true\ntitle: Ids\n---\n\n# Intro', ...[mcEx, textEx, parsonsEx, openEx].map(fence)].join('\n\n---\n\n');

let teacher: TestTeacher;
beforeAll(async () => {
  await seedDeck(SLUG, MD);
  teacher = await signedInTeacher(t.current().db, 'ids@example.com', 'Ids');
  await ownDecks(teacher);
});

interface Run {
  id: number;
  code: string;
  base: string;
  secret: string;
  student: TestStudent;
  deck: TeacherDeckResponse;
  internal: Record<string, Exercise>; // by type
  slide: Record<string, number>;
  post: (p: string, body?: unknown) => Promise<Response>;
  view: (slide: number) => Promise<StudentSlideResponse>;
}

async function run(): Promise<Run> {
  const res = await teacher.call('POST', '/api/teacher/presentations', { deck: SLUG });
  expect(res.status).toBe(201);
  const { id, liveCode } = (await res.json()) as { id: number; liveCode: string };
  const base = `/api/teacher/presentations/${id}`;
  const student = await joinAs(liveCode, 'Anna Huber');
  const deck = (await (await teacher.call('GET', `${base}/deck`)).json()) as TeacherDeckResponse;
  const internal: Record<string, Exercise> = {};
  const slide: Record<string, number> = {};
  for (const s of deck.slides) for (const ex of s.exercises) (internal[ex.type] = ex), (slide[ex.type] = s.index);
  const secret = (await findPresentationById(t.current().db, id))!.secret;
  return {
    id,
    code: liveCode,
    base,
    secret,
    student,
    deck,
    internal,
    slide,
    post: (p, body) => teacher.call('POST', `${base}${p}`, body ?? {}),
    view: async (n) => (await student.get(`/slides/${n}`)).json() as Promise<StudentSlideResponse>,
  };
}

const canonical = (v: unknown): string =>
  Array.isArray(v)
    ? `[${v.map(canonical).join(',')}]`
    : v && typeof v === 'object'
      ? `{${Object.entries(v).sort(([a], [b]) => (a < b ? -1 : 1)).map(([k, x]) => `${JSON.stringify(k)}:${canonical(x)}`).join(',')}}`
      : JSON.stringify(v);
const internalId = (slug: string, ordinal: number, k: number, ex: unknown) =>
  createHash('sha256').update(`${slug}:${ordinal}:${k}:${canonical(ex)}`).digest('hex').slice(0, 12);

/** The id formula and shuffle seed students could rebuild before the secret existed. */
function oldSeed(presentationId: number, exerciseId: string): number {
  let h = 0x811c9dc5;
  for (const ch of `${presentationId}:${exerciseId}`) {
    h ^= ch.charCodeAt(0);
    h = Math.imul(h, 0x01000193);
  }
  return h >>> 0;
}

/** True when `seed` undoes the shuffle: every displayed line sits where the seed's permutation says. */
function undoesShuffle(parsons: ParsonsExercise, shown: { code: string; indent: number }[], seed: number): boolean {
  const combined = [...parsons.solution, ...parsons.redHerrings];
  const perm = shuffled(
    combined.map((_, i) => i),
    seed
  );
  return shown.every((l, j) => combined[perm[j]!]!.code === l.code && combined[perm[j]!]!.indent === l.indent);
}

describe('attack: rebuild the id and the shuffle from visible data', () => {
  it('the id formula matches the internal id but never what students see', async () => {
    const r = await run();
    await r.post('/goto', { slide: r.slide.mc });
    await r.post('/exercise/start', { slide: r.slide.mc });
    const view = (await r.view(r.slide.mc!)).exercises![0]!;
    if (view.type !== 'mc') throw new Error('type');
    const realIndex = mcEx.correctIndex;
    const guesses = view.options.map((_, i) => ({ ...mcEx, options: view.options, correctIndex: i }));
    const hits = (target: string) => {
      const found: number[] = [];
      for (let ordinal = 1; ordinal <= 10; ordinal++)
        for (let k = 0; k < 2; k++)
          guesses.forEach((g, i) => {
            const h = internalId(SLUG, ordinal, k, g);
            if (target.startsWith(h) || h.startsWith(target.slice(0, 12))) found.push(i);
          });
      return found;
    };
    // Sanity: the attack does recover the correct option from the internal id ...
    expect(hits(r.internal.mc!.id)).toEqual([realIndex]);
    // ... and finds nothing in what the student gets.
    expect(view.id).not.toBe(r.internal.mc!.id);
    expect(hits(view.id)).toEqual([]);
  });

  it('no presentation id from 1 to 500 undoes the parsons shuffle, the real seed does', async () => {
    const r = await run();
    await r.post('/goto', { slide: r.slide.parsons });
    await r.post('/exercise/start', { slide: r.slide.parsons });
    const parsons = r.internal.parsons as ParsonsExercise;
    const view = (await r.view(r.slide.parsons!)).exercises![0]!;
    if (view.type !== 'parsons') throw new Error('type');
    expect(view.lines).toHaveLength(18);
    // Sanity of the check itself: the keyed seed undoes it, and so did the old formula back then.
    expect(undoesShuffle(parsons, view.lines, exerciseSeed(r.secret, parsons.id))).toBe(true);
    expect(undoesShuffle(parsons, view.lines, oldSeed(r.id, parsons.id))).toBe(false);
    for (let pid = 1; pid <= 500; pid++) {
      for (const eid of [parsons.id, view.id]) expect(undoesShuffle(parsons, view.lines, oldSeed(pid, eid)), `${pid}:${eid}`).toBe(false);
    }
  });
});

describe('what students receive', () => {
  it('contains neither the secret, nor internal ids, nor the deck version', async () => {
    const r = await run();
    const bodies: string[] = [];
    const get = async (p: string) => {
      const res = await r.student.get(p);
      expect(res.status, p).toBe(200);
      return res;
    };
    const stateRes = await get('/state');
    bodies.push(await stateRes.clone().text());
    const etag = stateRes.headers.get('ETag')!;
    const state = (await stateRes.json()) as StudentState;
    expect(state.deckVersion).toBe(publicDeckVersion(r.secret, r.deck.version));
    bodies.push(etag, await (await get(`/deck-css?v=${state.deckVersion}`)).text());
    for (const type of ['mc', 'text', 'parsons', 'open']) {
      const slide = r.slide[type]!;
      await r.post('/goto', { slide });
      await r.post('/exercise/start', { slide });
      bodies.push(JSON.stringify(await r.view(slide)));
      const ex = (await r.view(slide)).exercises![0]!;
      const payload = type === 'mc' ? { type, choice: 0 } : type === 'text' ? { type, answer: 'x' } : type === 'open' ? { type, text: 'hi' } : { type, order: ['0'] };
      expect((await r.student.call('POST', '/answers', { slide, answers: [{ exerciseId: ex.id, payload }] })).status).toBe(200);
      await r.post('/exercise/close', { slide });
      bodies.push(JSON.stringify(await r.view(slide)));
      if (type !== 'open') await r.post('/exercise/reveal', { slide });
      bodies.push(JSON.stringify(await r.view(slide)));
      bodies.push(await (await get('/state')).text());
    }
    const forbidden = [r.secret, r.deck.version, r.deck.version.slice(0, 12), ...Object.values(r.internal).map((e) => e.id)];
    expect(forbidden.every((f) => f.length >= 12)).toBe(true);
    for (const body of bodies) for (const f of forbidden) expect(body.includes(f), `${f} in ${body.slice(0, 80)}`).toBe(false);
  });

  it('refuses an internal id as the exerciseId of an answer', async () => {
    const r = await run();
    await r.post('/goto', { slide: r.slide.mc });
    await r.post('/exercise/start', { slide: r.slide.mc });
    const res = await r.student.call('POST', '/answers', {
      slide: r.slide.mc,
      answers: [{ exerciseId: r.internal.mc!.id, payload: { type: 'mc', choice: 2 } }],
    });
    expect(res.status).toBe(400);
    const stored = await t.current().db<{ n: number }[]>`SELECT COUNT(*) AS n FROM answers a JOIN participants p ON p.id = a.participant_id WHERE p.presentation_id = ${r.id}`;
    expect(Number(stored[0]!.n)).toBe(0);
  });

  it('gives each presentation of one deck its own ids, shuffle and version', async () => {
    const a = await run();
    const b = await run();
    expect(a.internal.mc!.id).toBe(b.internal.mc!.id);
    expect(a.secret).not.toBe(b.secret);
    const views = async (r: Run) => {
      const out: Record<string, unknown> = {};
      for (const type of ['mc', 'text', 'parsons']) {
        await r.post('/goto', { slide: r.slide[type] });
        await r.post('/exercise/start', { slide: r.slide[type] });
        out[type] = (await r.view(r.slide[type]!)).exercises![0];
        await r.post('/exercise/close', { slide: r.slide[type] });
      }
      return out as Record<string, { id: string; lines?: { code: string }[] }>;
    };
    const [va, vb] = [await views(a), await views(b)];
    for (const type of ['mc', 'text', 'parsons']) expect(va[type]!.id, type).not.toBe(vb[type]!.id);
    expect(va.parsons!.lines!.map((l) => l.code)).not.toEqual(vb.parsons!.lines!.map((l) => l.code));
    const sa = (await (await a.student.get('/state')).json()) as StudentState;
    const sb = (await (await b.student.get('/state')).json()) as StudentState;
    expect(sa.deckVersion).not.toBe(sb.deckVersion);
  });
});

describe('submit, close, reveal', () => {
  it('still works; the teacher side and stored answers keep internal ids', async () => {
    const r = await run();
    const db = t.current().db;
    const slide = r.slide.mc!;
    await r.post('/goto', { slide });
    await r.post('/exercise/start', { slide });
    const mc = r.internal.mc as Extract<Exercise, { type: 'mc' }>;
    const pubMc = publicExerciseId(r.secret, mc.id);
    expect((await r.view(slide)).exercises![0]!.id).toBe(pubMc);
    const sent = await r.student.call('POST', '/answers', { slide, answers: [{ exerciseId: pubMc, payload: { type: 'mc', choice: mc.correctIndex } }] });
    expect(sent.status).toBe(200);

    const stored = await db<{ exerciseId: string }[]>`SELECT a.exercise_id AS exerciseId FROM answers a JOIN participants p ON p.id = a.participant_id WHERE p.presentation_id = ${r.id}`;
    expect(stored.map((s) => s.exerciseId)).toEqual([mc.id]);

    await r.post('/exercise/close', { slide });
    expect((await r.post('/exercise/reveal', { slide })).status).toBe(200);
    const revealed = await r.view(slide);
    expect(Object.keys(revealed.mine!)).toEqual([pubMc]);
    expect(revealed.mine![pubMc]).toMatchObject({ correct: true, score: 1 });
    expect(Object.keys(revealed.solutions!)).toEqual([pubMc]);
    expect(revealed.solutions![pubMc]).toEqual({ type: 'mc', correctIndex: mc.correctIndex });

    const state = (await (await teacher.call('GET', r.base)).json()) as TeacherPresentationState;
    expect(state.runs[0]!.exercises.map((e) => e.id)).toEqual([mc.id]);
    expect(state.runs[0]!.exercises[0]).toMatchObject({ answered: 1 });
  });

  it('reads answers stored under internal ids and keeps the open answers of the teacher', async () => {
    const r = await run();
    const db = t.current().db;
    const slide = r.slide.open!;
    await r.post('/goto', { slide });
    await r.post('/exercise/start', { slide });
    const open = r.internal.open!;
    const pub = (await r.view(slide)).exercises![0]!.id;
    expect(pub).toBe(publicExerciseId(r.secret, open.id));
    const runId = (await db<{ id: number }[]>`SELECT id FROM exercise_runs WHERE presentation_id = ${r.id}`)[0]!.id;
    const who = (await db<{ id: number }[]>`SELECT id FROM participants WHERE presentation_id = ${r.id}`)[0]!.id;
    // As written by the server before the keyed ids existed: the internal id.
    await upsertAnswer(db, runId, who, open.id, { type: 'open', text: 'old answer' }, 1);
    expect((await r.view(slide)).mine).toEqual({ [pub]: { payload: { type: 'open', text: 'old answer' } } });
    const open1 = (await (await teacher.call('GET', `${r.base}/open-answers?slide=${slide}`)).json()) as {
      exercises: { exerciseId: string; answers: { name: string; text?: string }[] }[];
    };
    expect(open1.exercises[0]).toMatchObject({ exerciseId: open.id, answers: [{ name: 'Anna Huber', text: 'old answer' }] });
  });

  it('keys parsons solutions by the public line ids', async () => {
    const r = await run();
    const slide = r.slide.parsons!;
    await r.post('/goto', { slide });
    await r.post('/exercise/start', { slide });
    const parsons = r.internal.parsons as ParsonsExercise;
    const view = (await r.view(slide)).exercises![0]!;
    if (view.type !== 'parsons') throw new Error('type');
    const pid = view.id;
    await r.post('/exercise/close', { slide });
    await r.post('/exercise/reveal', { slide });
    const sol = (await r.view(slide)).solutions![pid]!;
    if (sol.type !== 'parsons') throw new Error('type');
    const byId = new Map(view.lines.map((l) => [l.id, l]));
    expect(sol.order.map((id) => byId.get(id)!.code)).toEqual(parsons.solution.map((l) => l.code));
  });
});

describe('publicDeckVersion', () => {
  it('is keyed', () => {
    expect(publicDeckVersion('a'.repeat(64), 'v1')).toMatch(/^[0-9a-f]{16}$/);
    expect(publicDeckVersion('a'.repeat(64), 'v1')).not.toBe(publicDeckVersion('b'.repeat(64), 'v1'));
  });
});
