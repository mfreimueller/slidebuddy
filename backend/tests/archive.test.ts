import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { app } from '../src/app.js';
import type { CourseDetailResponse, ReviewResponse, StudentCourseResponse } from '../src/lib/api_types.js';
import { listCourseDecks } from '../src/lib/course_decks.js';
import { getDeckStore } from '../src/lib/decks/store.js';
import { ensureArchived } from '../src/lib/school_years.js';
import { COURSE_A, COURSE_B, COURSE_OLD, TEACHER_EMAIL, assignDeck, studentSession, useCourseRoster, type TestStudentSession } from './course_fixtures.js';
import { ownDecks, seedDeck } from './deck_fixtures.js';
import { signedInTeacher, useTestDb, type TestTeacher } from './helpers.js';
import { usePilotDeck } from './live_helpers.js';

const t = useTestDb();
let cleanup: () => void;
let teacher: TestTeacher;
let anna: TestStudentSession;

const deckMd = (title: string) => `---\nmarp: true\ntitle: ${title}\n---\n\n# ${title} one\n\n![pic](img.png)\n\n---\n\n# ${title} two\n`;
const png = (text: string) => [{ path: 'img.png', bytes: Buffer.from(text) }];
const store = () => getDeckStore();

beforeAll(async () => {
  cleanup = await useCourseRoster();
  teacher = await signedInTeacher(t.current().db, TEACHER_EMAIL, 'T');
  await ownDecks(teacher);
  anna = await studentSession(t.current().db, 'anna@example.org');
});
afterAll(() => cleanup());
beforeEach(async () => {
  const db = t.current().db;
  await db`DELETE FROM course_decks`;
  await db`DELETE FROM school_years`;
  await db`DELETE FROM presentations`;
});

const pinnedOf = async (courseId: string, slug = 'd1') =>
  (await listCourseDecks(t.current().db, courseId)).find((d) => d.deckSlug === slug)?.pinnedSnapshotId ?? null;

describe('ensureArchived', () => {
  it('pins the decks of an archived year to a snapshot, once', async () => {
    const db = t.current().db;
    await seedDeck('d1', deckMd('Old'), png('OLD-BYTES'));
    await assignDeck(db, COURSE_OLD, 'd1', 1, 2);
    await assignDeck(db, COURSE_A, 'd1', 1, 2);

    expect(await ensureArchived(db)).toEqual(['2001/02']);
    const pin = await pinnedOf(COURSE_OLD);
    expect(pin).toBeGreaterThan(0);
    expect((await store().getSnapshot(pin!))?.title).toBe('Old');
    expect(await pinnedOf(COURSE_A)).toBeNull();
    const [row] = await db<{ archivedAt: Date | null }[]>`SELECT archived_at AS archivedAt FROM school_years WHERE id = '2001/02'`;
    expect(row?.archivedAt).toBeTruthy();

    // A later edit must not move the pin, and a second run does nothing.
    await seedDeck('d1', deckMd('New'), png('NEW-BYTES'));
    expect(await ensureArchived(db)).toEqual([]);
    expect(await pinnedOf(COURSE_OLD)).toBe(pin);
  });

  it('leaves the pin empty and warns for a deck that is gone or does not render', async () => {
    const db = t.current().db;
    await assignDeck(db, COURSE_OLD, 'ghost', 1, 2);
    await ensureArchived(db);
    expect(await pinnedOf(COURSE_OLD, 'ghost')).toBeNull();
    const [y] = await db<{ n: number }[]>`SELECT COUNT(*) AS n FROM school_years WHERE id = '2001/02' AND archived_at IS NOT NULL`;
    expect(Number(y?.n)).toBe(1);
    const detail = (await (await teacher.call('GET', `/api/courses/${COURSE_OLD}`)).json()) as CourseDetailResponse;
    expect(detail.pinWarning).toBe(true);
  });
});

describe('pinned deck in student review', () => {
  let pin: number;
  beforeEach(async () => {
    const db = t.current().db;
    await seedDeck('d1', deckMd('Old'), png('OLD-BYTES'));
    pin = await store().snapshot('d1');
    await assignDeck(db, COURSE_OLD, 'd1', 1, 2);
    await db`UPDATE course_decks SET pinned_snapshot_id = ${pin} WHERE course_id = ${COURSE_OLD}`;
    await assignDeck(db, COURSE_A, 'd1', 1, 2);
    await seedDeck('d1', deckMd('New'), png('NEW-BYTES'));
  });

  it('serves the pinned snapshot for an archived course and the current deck otherwise', async () => {
    const old = (await (await anna.get(`/api/student/courses/${COURSE_OLD}/decks/d1`)).json()) as ReviewResponse;
    expect(old.title).toBe('Old');
    expect(old.slides[0]!.html).toContain(`/api/decks/d1/s/${pin}/assets/img.png`);
    const cur = (await (await anna.get(`/api/student/courses/${COURSE_A}/decks/d1`)).json()) as ReviewResponse;
    expect(cur.title).toBe('New');
    expect(cur.slides[0]!.html).toContain('/api/decks/d1/assets/img.png');
  });

  it('serves pinned assets from the snapshot on the public and the student route', async () => {
    const pub = await app.request(`/api/decks/d1/s/${pin}/assets/img.png`);
    expect(pub.status).toBe(200);
    expect(pub.headers.get('Content-Type')).toBe('image/png');
    expect(pub.headers.get('Cache-Control')).toContain('immutable');
    expect(await pub.text()).toBe('OLD-BYTES');
    expect(await (await app.request('/api/decks/d1/assets/img.png')).text()).toBe('NEW-BYTES');
    const stu = await anna.get(`/api/student/courses/${COURSE_OLD}/decks/d1/assets/img.png`);
    expect(await stu.text()).toBe('OLD-BYTES');
  });

  it('only serves a snapshot under the slug of its own deck, and no odd paths', async () => {
    await seedDeck('other', deckMd('Other'));
    const get = async (p: string) => (await app.request(p)).status;
    expect(await get(`/api/decks/other/s/${pin}/assets/img.png`)).toBe(404);
    expect(await get('/api/decks/d1/s/0/assets/img.png')).toBe(404);
    expect(await get('/api/decks/d1/s/abc/assets/img.png')).toBe(404);
    expect(await get(`/api/decks/d1/s/${pin + 1000}/assets/img.png`)).toBe(404);
    expect(await get(`/api/decks/d1/s/${pin}/assets/..%2F..%2Fdeck.md`)).toBe(404);
    expect(await get(`/api/decks/d1/s/${pin}/assets/../img.png`)).toBe(404);
    expect(await get(`/api/decks/d1/s/${pin}/assets/%2e%2e/d1/img.png`)).toBe(404);
    expect(await get(`/api/decks/d1/s/${pin}/assets/deck.md`)).toBe(404);
    expect(await get(`/api/decks/d1/s/${pin}/assets/.git/config`)).toBe(404);
    expect(await get(`/api/decks/d1/s/${pin}/assets/missing.png`)).toBe(404);
  });

  it('getSnapshot returns null for an unknown id and caches a known one', async () => {
    expect(await store().getSnapshot(999999)).toBeNull();
    expect(await store().getSnapshot(0)).toBeNull();
    expect((await store().getSnapshot(pin))?.title).toBe('Old');
    expect(await store().getSnapshot(pin)).toBe(await store().getSnapshot(pin)); // cached
  });

  it('counts the open slides of the deck that is served, pinned or current', async () => {
    await seedDeck('d1', deckMd('New') + '\n---\n\n# New three\n'); // 3 slides now, the pin has 2
    const course = async (id: string) =>
      ((await (await anna.get(`/api/student/courses/${id}`)).json()) as StudentCourseResponse).decks[0]!;
    expect(await course(COURSE_OLD)).toMatchObject({ slideCount: 2, openSlides: 2, totalOpenSlides: 2 });
    expect(await course(COURSE_A)).toMatchObject({ slideCount: 3, openSlides: 2, totalOpenSlides: 3 });
  });

  it('serves the current deck for a pin when the year is not archived', async () => {
    await t.current().db`UPDATE course_decks SET pinned_snapshot_id = ${pin} WHERE course_id = ${COURSE_A}`;
    const res = (await (await anna.get(`/api/student/courses/${COURSE_A}/decks/d1`)).json()) as ReviewResponse;
    expect(res.title).toBe('New');
  });
});

describe('archived courses are read-only for the teacher', () => {
  const OLD = `/api/courses/${COURSE_OLD}`;
  beforeEach(async () => {
    await usePilotDeck();
    await assignDeck(t.current().db, COURSE_OLD, '06-tdd-first', 1, 0);
  });

  it('answers 409 ARCHIVED for every change', async () => {
    const code = async (r: Promise<Response>) => ((await (await r).json()) as { error: string }).error;
    expect(await code(teacher.call('POST', `${OLD}/decks`, { slug: '06-tdd-first' }))).toBe('ARCHIVED');
    expect(await code(teacher.call('PUT', `${OLD}/decks/order`, { slugs: ['06-tdd-first'] }))).toBe('ARCHIVED');
    expect(await code(teacher.call('PATCH', `${OLD}/decks/06-tdd-first`, { unlockedTo: 3 }))).toBe('ARCHIVED');
    expect(await code(teacher.call('DELETE', `${OLD}/decks/06-tdd-first`))).toBe('ARCHIVED');
    expect(await code(teacher.call('POST', `${OLD}/presentations`, { slug: '06-tdd-first' }))).toBe('ARCHIVED');
  });

  it('refuses copying into an archived course but allows copying out of it', async () => {
    const into = await teacher.call('POST', `/api/courses/${COURSE_A}/decks/copy`, { slugs: ['06-tdd-first'], targets: [COURSE_OLD] });
    expect(into.status).toBe(400);
    const out = await teacher.call('POST', `${OLD}/decks/copy`, { slugs: ['06-tdd-first'], targets: [COURSE_B] });
    expect(out.status).toBe(200);
  });

  it('still allows code, revoke, restore and participation', async () => {
    expect((await teacher.call('POST', `${OLD}/code`)).status).toBe(200);
    expect((await teacher.call('POST', `${OLD}/students/anna@example.org/revoke`)).status).toBe(204);
    expect((await teacher.call('POST', `${OLD}/students/anna@example.org/restore`)).status).toBe(204);
    expect((await teacher.call('GET', `${OLD}/participation`)).status).toBe(200);
    expect((await teacher.call('GET', `${OLD}/decks`)).status).toBe(200);
  });
});
