import { describe, it, expect, beforeAll } from 'vitest';
import { codeTaken, CODE_LENGTH } from '../src/lib/access_code.js';
import { createPresentation, endPresentation } from '../src/lib/presentations.js';
import {
  createReviewCode,
  findActiveReviewCode,
  listReviewCodes,
  revokeReviewCode,
} from '../src/lib/review_codes.js';
import { addTeacher } from '../src/lib/teachers.js';
import { useTestDb } from './helpers.js';

const t = useTestDb();
let teacherId: number;
let otherTeacherId: number;

beforeAll(async () => {
  const db = t.current().db;
  teacherId = (await addTeacher(db, 'rc-a@example.com', 'A')).teacher.id;
  otherTeacherId = (await addTeacher(db, 'rc-b@example.com', 'B')).teacher.id;
});

describe('review codes', () => {
  it('creates a code that can be found while active', async () => {
    const db = t.current().db;
    const rc = await createReviewCode(db, teacherId, 'tdd-first', 12, '  3HIF Moodle ');
    expect(rc).toMatchObject({ deckSlug: 'tdd-first', maxSlide: 12, label: '3HIF Moodle', revokedAt: null });
    expect(rc.code).toHaveLength(CODE_LENGTH);
    expect(await findActiveReviewCode(db, rc.code)).toEqual(rc);
    expect(await findActiveReviewCode(db, 'ZZZZZZ')).toBeNull();
  });

  it('stores a blank label as null and rejects bad ranges', async () => {
    const db = t.current().db;
    expect((await createReviewCode(db, teacherId, 'd', 3, '   ')).label).toBeNull();
    expect((await createReviewCode(db, teacherId, 'd', 3)).label).toBeNull();
    await expect(createReviewCode(db, teacherId, 'd', 0)).rejects.toMatchObject({ status: 400 });
    await expect(createReviewCode(db, teacherId, 'd', 2.5)).rejects.toMatchObject({ status: 400 });
  });

  it('revoking hides the code from findActive but keeps it in the list', async () => {
    const db = t.current().db;
    const rc = await createReviewCode(db, teacherId, 'd', 5);
    expect(await revokeReviewCode(db, teacherId, rc.id)).toBe(true);
    expect(await findActiveReviewCode(db, rc.code)).toBeNull();
    const listed = (await listReviewCodes(db, teacherId)).find((x) => x.id === rc.id);
    expect(listed?.revokedAt).not.toBeNull();
    // Idempotent: the original revocation time stays.
    expect(await revokeReviewCode(db, teacherId, rc.id)).toBe(true);
    expect((await listReviewCodes(db, teacherId)).find((x) => x.id === rc.id)!.revokedAt).toBe(listed!.revokedAt);
  });

  it('only the owner can revoke or list a code', async () => {
    const db = t.current().db;
    const rc = await createReviewCode(db, teacherId, 'd', 5);
    expect(await revokeReviewCode(db, otherTeacherId, rc.id)).toBe(false);
    expect(await findActiveReviewCode(db, rc.code)).not.toBeNull();
    expect((await listReviewCodes(db, otherTeacherId)).map((x) => x.id)).not.toContain(rc.id);
    expect(await revokeReviewCode(db, teacherId, 999_999)).toBe(false);
  });

  it('lists newest first', async () => {
    const db = t.current().db;
    const first = await createReviewCode(db, otherTeacherId, 'd', 1);
    const second = await createReviewCode(db, otherTeacherId, 'd', 2);
    expect((await listReviewCodes(db, otherTeacherId)).map((x) => x.id)).toEqual([second.id, first.id]);
  });

  it('survives the end of a presentation and shares one namespace with live codes', async () => {
    const db = t.current().db;
    const p = await createPresentation(db, teacherId, 'd');
    const rc = await createReviewCode(db, teacherId, 'd', 4);
    expect(await codeTaken(db, p.liveCode!)).toBe(true);
    expect(await codeTaken(db, rc.code)).toBe(true);
    await endPresentation(db, p.id);
    expect(await codeTaken(db, p.liveCode!)).toBe(false);
    expect(await findActiveReviewCode(db, rc.code)).not.toBeNull();
  });
});
