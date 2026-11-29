import { describe, it, expect, beforeAll } from 'vitest';
import {
  answerCounts,
  answersForExercise,
  closeRun,
  findOpenRun,
  findRun,
  ownAnswers,
  revealRun,
  runsForPresentation,
  startRun,
  upsertAnswer,
} from '../src/lib/answers.js';
import {
  ONLINE_WINDOW_MS,
  cleanName,
  findParticipantByToken,
  heartbeat,
  initials,
  joinPresentation,
  kickParticipant,
  listParticipants,
} from '../src/lib/participants.js';
import { createPresentation, findPresentationById, type Presentation } from '../src/lib/presentations.js';
import { addTeacher } from '../src/lib/teachers.js';
import { useTestDb } from './helpers.js';

const t = useTestDb();
let teacherId: number;

beforeAll(async () => {
  teacherId = (await addTeacher(t.current().db, 'run@example.com', 'R')).teacher.id;
});

const fresh = (slug = 'deck'): Promise<Presentation> => createPresentation(t.current().db, teacherId, slug);
const rev = async (p: Presentation): Promise<number> => (await findPresentationById(t.current().db, p.id))!.rev;

describe('participants', () => {
  it('cleans names and derives initials', () => {
    expect(cleanName('  Anna   HUBER ')).toBe('Anna HUBER');
    expect(initials('Anna Huber')).toBe('AH');
    expect(initials('  max ')).toBe('M');
    expect(initials('Anna Maria von Huber')).toBe('AH');
    expect(initials('élodie')).toBe('É');
  });

  it('joins with a hashed token that can be looked up again', async () => {
    const db = t.current().db;
    const p = await fresh();
    const joined = await joinPresentation(db, p.id, '  Anna   Huber ');
    expect(joined.name).toBe('Anna Huber');
    const row = await findParticipantByToken(db, joined.token);
    expect(row).toMatchObject({ id: joined.id, presentationId: p.id, name: 'Anna Huber', kicked: 0 });
    expect(await findParticipantByToken(db, 'nope')).toBeNull();
    const stored = await db<{ token_hash: string }[]>`SELECT token_hash FROM participants WHERE id = ${joined.id}`;
    expect(stored[0]!.token_hash).not.toContain(joined.token);
  });

  it('allows duplicate names; tokens keep them apart', async () => {
    const db = t.current().db;
    const p = await fresh();
    const a = await joinPresentation(db, p.id, 'Alex');
    const b = await joinPresentation(db, p.id, 'Alex');
    expect(a.id).not.toBe(b.id);
    expect((await listParticipants(db, p.id)).map((x) => x.name)).toEqual(['Alex', 'Alex']);
  });

  it('tracks presence by heartbeat and hides kicked participants from online', async () => {
    const db = t.current().db;
    const p = await fresh();
    const a = await joinPresentation(db, p.id, 'Anna Huber');
    const b = await joinPresentation(db, p.id, 'Ben');
    const now = new Date();
    await heartbeat(db, a.id, new Date(now.getTime() - ONLINE_WINDOW_MS - 1000));
    await heartbeat(db, b.id, now);

    let list = await listParticipants(db, p.id, now);
    expect(list.map((x) => [x.name, x.initials, x.online])).toEqual([
      ['Anna Huber', 'AH', false],
      ['Ben', 'B', true],
    ]);

    await heartbeat(db, a.id, now);
    expect(await kickParticipant(db, p.id, b.id)).toBe(true);
    list = await listParticipants(db, p.id, now);
    expect(list.map((x) => [x.online, x.kicked])).toEqual([[true, false], [false, true]]);
    expect((await findParticipantByToken(db, b.token))!.kicked).toBe(1);
  });

  it('kick only works inside the same presentation', async () => {
    const db = t.current().db;
    const p = await fresh();
    const other = await fresh();
    const a = await joinPresentation(db, p.id, 'Anna');
    expect(await kickParticipant(db, other.id, a.id)).toBe(false);
    expect(await kickParticipant(db, p.id, 999_999)).toBe(false);
    expect((await findParticipantByToken(db, a.token))!.kicked).toBe(0);
  });
});

describe('exercise runs', () => {
  it('walks open -> closed -> revealed and bumps rev on every step', async () => {
    const db = t.current().db;
    const p = await fresh();
    expect(await rev(p)).toBe(1);

    const run = await startRun(db, p.id, 4);
    expect(run).toMatchObject({ presentationId: p.id, slide: 4, phase: 'open' });
    expect(await rev(p)).toBe(2);
    expect((await findOpenRun(db, p.id))?.id).toBe(run.id);

    expect((await closeRun(db, p.id, 4)).phase).toBe('closed');
    expect(await rev(p)).toBe(3);
    expect(await findOpenRun(db, p.id)).toBeNull();

    expect((await revealRun(db, p.id, 4)).phase).toBe('revealed');
    expect(await rev(p)).toBe(4);
    expect((await findRun(db, p.id, 4))!.phase).toBe('revealed');
  });

  it('refuses illegal transitions without bumping rev', async () => {
    const db = t.current().db;
    const p = await fresh();
    await expect(closeRun(db, p.id, 2)).rejects.toMatchObject({ status: 409 });
    await startRun(db, p.id, 2);
    await expect(revealRun(db, p.id, 2)).rejects.toMatchObject({ status: 409 });
    await closeRun(db, p.id, 2);
    await expect(closeRun(db, p.id, 2)).rejects.toMatchObject({ status: 409 });
    expect(await rev(p)).toBe(3);
  });

  it('allows one open run at a time and never restarts a slide', async () => {
    const db = t.current().db;
    const p = await fresh();
    await startRun(db, p.id, 2);
    await expect(startRun(db, p.id, 6)).rejects.toMatchObject({ status: 409, code: 'RUN_ACTIVE' });
    await closeRun(db, p.id, 2);
    await expect(startRun(db, p.id, 2)).rejects.toMatchObject({ status: 409, code: 'RUN_EXISTS' });
    await startRun(db, p.id, 6);
    expect((await runsForPresentation(db, p.id)).map((r) => [r.slide, r.phase])).toEqual([
      [2, 'closed'],
      [6, 'open'],
    ]);
  });

  it('keeps runs of different presentations apart', async () => {
    const db = t.current().db;
    const a = await fresh();
    const b = await fresh();
    await startRun(db, a.id, 3);
    await startRun(db, b.id, 3);
    await closeRun(db, a.id, 3);
    expect((await findRun(db, b.id, 3))!.phase).toBe('open');
  });

  it('answers 404 for a presentation that is gone', async () => {
    await expect(startRun(t.current().db, 999_999, 2)).rejects.toMatchObject({ status: 404 });
  });
});

describe('answers', () => {
  it('re-submission replaces the answer; one row per participant and exercise', async () => {
    const db = t.current().db;
    const p = await fresh();
    const who = await joinPresentation(db, p.id, 'Anna');
    const run = await startRun(db, p.id, 2);

    await upsertAnswer(db, run.id, who.id, 'ex1', { type: 'mc', choice: 0 }, 0);
    await upsertAnswer(db, run.id, who.id, 'ex1', { type: 'mc', choice: 2 }, 1);
    await upsertAnswer(db, run.id, who.id, 'ex2', { type: 'text', answer: 'x' }, 0);

    const rows = await answersForExercise(db, run.id, 'ex1');
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ name: 'Anna', payload: { type: 'mc', choice: 2 }, score: 1, correct: true });

    const own = await ownAnswers(db, run.id, who.id);
    expect([...own.keys()].sort()).toEqual(['ex1', 'ex2']);
    expect(own.get('ex2')).toMatchObject({ score: 0, correct: false });
    expect(await ownAnswers(db, run.id, who.id + 999)).toEqual(new Map());
  });

  it('counts answers per exercise of a run', async () => {
    const db = t.current().db;
    const p = await fresh();
    const a = await joinPresentation(db, p.id, 'A');
    const b = await joinPresentation(db, p.id, 'B');
    const run = await startRun(db, p.id, 2);
    await upsertAnswer(db, run.id, a.id, 'ex1', { type: 'mc', choice: 0 }, 1);
    await upsertAnswer(db, run.id, b.id, 'ex1', { type: 'mc', choice: 1 }, 0);
    await upsertAnswer(db, run.id, a.id, 'ex2', { type: 'mc', choice: 1 }, 0);
    expect(await answerCounts(db, run.id)).toEqual(new Map([['ex1', 2], ['ex2', 1]]));
  });

  it('does not bump the student-facing rev', async () => {
    const db = t.current().db;
    const p = await fresh();
    const who = await joinPresentation(db, p.id, 'Anna');
    const run = await startRun(db, p.id, 2);
    const before = await rev(p);
    await upsertAnswer(db, run.id, who.id, 'ex1', { type: 'mc', choice: 0 }, 1);
    expect(await rev(p)).toBe(before);
  });

  it('keeps a kicked participant\'s answers so aggregates stay stable', async () => {
    const db = t.current().db;
    const p = await fresh();
    const who = await joinPresentation(db, p.id, 'Anna');
    const run = await startRun(db, p.id, 2);
    await upsertAnswer(db, run.id, who.id, 'ex1', { type: 'mc', choice: 0 }, 1);
    await kickParticipant(db, p.id, who.id);
    // Kicking keeps the answer so aggregates stay stable; only the token stops working.
    expect(await answerCounts(db, run.id)).toEqual(new Map([['ex1', 1]]));
  });
});
