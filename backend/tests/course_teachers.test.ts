import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { app } from '../src/app.js';
import type { CourseDetailResponse, CourseListResponse } from '../src/lib/api_types.js';
import { COURSE_A, COURSE_B, COURSE_FOREIGN, COURSE_OLD, TEACHER_EMAIL, assignDeck, useCourseRoster } from './course_fixtures.js';
import { signedInTeacher, useTestDb, type TestTeacher } from './helpers.js';
import { ownDecks, shareDeck } from './deck_fixtures.js';
import { PILOT, usePilotDeck } from './live_helpers.js';

// Course co-teachers (docs/spec-ownership-public-auth.md §3.3): invited teachers have the rights of roster teachers.

const t = useTestDb();
let cleanup: () => void;
let roster: TestTeacher; // teaches COURSE_A and COURSE_B and COURSE_OLD by the roster
let guest: TestTeacher; // invited by the tests
let stranger: TestTeacher; // never invited

beforeAll(async () => {
  await usePilotDeck();
  cleanup = await useCourseRoster();
  const db = t.current().db;
  roster = await signedInTeacher(db, TEACHER_EMAIL, 'Rita Roster');
  await ownDecks(roster);
  guest = await signedInTeacher(db, 'guest@example.org', 'Gustav Guest');
  stranger = await signedInTeacher(db, 'stranger@example.org', 'Sabine Stranger');
});
afterAll(() => cleanup());
beforeEach(async () => {
  const db = t.current().db;
  await db`DELETE FROM course_teachers`;
  await db`DELETE FROM presentations`;
  await db`DELETE FROM course_decks`;
});

const teachers = (who: TestTeacher, courseId = COURSE_A) => who.call('GET', `/api/courses/${courseId}/teachers`);
const invite = (who: TestTeacher, email: string, courseId = COURSE_A) => who.call('POST', `/api/courses/${courseId}/teachers`, { email });
const remove = (who: TestTeacher, email: string, courseId = COURSE_A) => who.call('DELETE', `/api/courses/${courseId}/teachers/${encodeURIComponent(email)}`);

describe('GET /api/courses/:id/teachers', () => {
  it('lists the roster teachers with their names, then the invited ones', async () => {
    expect(await (await teachers(roster)).json()).toEqual([{ email: TEACHER_EMAIL, name: 'Rita Roster', source: 'roster' }]);
    expect((await invite(roster, 'guest@example.org')).status).toBe(201);
    expect(await (await teachers(roster)).json()).toEqual([
      { email: TEACHER_EMAIL, name: 'Rita Roster', source: 'roster' },
      { email: 'guest@example.org', name: 'Gustav Guest', source: 'invited' },
    ]);
    // An invited teacher sees the same list.
    expect((await (await teachers(guest)).json()).map((x: { email: string }) => x.email)).toEqual([TEACHER_EMAIL, 'guest@example.org']);
  });

  it('gives a roster teacher without a SlideBuddy account a null name', async () => {
    const res = await teachers(roster, COURSE_FOREIGN);
    expect(res.status).toBe(404); // not their course
    const db = t.current().db;
    await db`INSERT INTO course_teachers (course_id, teacher_email, added_by, added_at) VALUES (${COURSE_FOREIGN}, ${TEACHER_EMAIL}, NULL, ${new Date()})`;
    // The roster teacher of COURSE_FOREIGN has no account: other@example.org.
    const body = await (await teachers(roster, COURSE_FOREIGN)).json();
    expect(body).toEqual([{ email: 'other@example.org', name: null, source: 'roster' }, { email: TEACHER_EMAIL, name: 'Rita Roster', source: 'invited' }]);
  });

  it('is 404 for non-teachers and needs a session', async () => {
    expect((await teachers(stranger)).status).toBe(404);
    expect((await app.request(`/api/courses/${COURSE_A}/teachers`)).status).toBe(401);
  });
});

describe('POST /api/courses/:id/teachers', () => {
  it('invites a registered teacher; the email is normalised', async () => {
    const res = await invite(roster, '  Guest@Example.org ');
    expect(res.status).toBe(201);
    expect(await res.json()).toEqual({ email: 'guest@example.org', name: 'Gustav Guest', source: 'invited' });
    const rows = await t.current().db<{ addedBy: number }[]>`SELECT added_by AS addedBy FROM course_teachers WHERE course_id = ${COURSE_A}`;
    expect(rows).toEqual([{ addedBy: roster.id }]);
  });

  it('404 TEACHER_NOT_FOUND for an unknown email, nothing stored', async () => {
    const res = await invite(roster, 'nobody@example.org');
    expect(res.status).toBe(404);
    expect((await res.json()).error).toBe('TEACHER_NOT_FOUND');
    expect(await (await teachers(roster)).json()).toHaveLength(1);
  });

  it('409 ALREADY_TEACHER for roster and for already invited teachers', async () => {
    const onRoster = await invite(roster, TEACHER_EMAIL.toUpperCase());
    expect(onRoster.status).toBe(409);
    expect((await onRoster.json()).error).toBe('ALREADY_TEACHER');
    expect((await invite(roster, 'guest@example.org')).status).toBe(201);
    const again = await invite(roster, 'guest@example.org');
    expect(again.status).toBe(409);
    expect((await again.json()).error).toBe('ALREADY_TEACHER');
  });

  it('an invited teacher can invite further teachers; a stranger cannot, and bad bodies are 400', async () => {
    await invite(roster, 'guest@example.org');
    expect((await invite(guest, 'stranger@example.org')).status).toBe(201);
    await t.current().db`DELETE FROM course_teachers WHERE teacher_email = 'stranger@example.org'`;
    expect((await invite(stranger, 'stranger@example.org')).status).toBe(404);
    expect((await roster.call('POST', `/api/courses/${COURSE_A}/teachers`, {})).status).toBe(400);
  });

  it('is read-only for an archived school year, like the other course changes', async () => {
    const res = await invite(roster, 'guest@example.org', COURSE_OLD);
    expect(res.status).toBe(409);
    expect((await res.json()).error).toBe('ARCHIVED');
    expect((await teachers(roster, COURSE_OLD)).status).toBe(200); // listing still works
  });
});

describe('DELETE /api/courses/:id/teachers/:email', () => {
  it('removes an invited teacher, who then loses access', async () => {
    await invite(roster, 'guest@example.org');
    expect((await guest.call('GET', `/api/courses/${COURSE_A}`)).status).toBe(200);
    expect((await remove(roster, 'Guest@example.org')).status).toBe(204);
    expect((await guest.call('GET', `/api/courses/${COURSE_A}`)).status).toBe(404);
    expect(await (await teachers(roster)).json()).toHaveLength(1);
  });

  it('409 ROSTER_TEACHER for roster teachers, 404 for unknown ones', async () => {
    const res = await remove(roster, TEACHER_EMAIL);
    expect(res.status).toBe(409);
    expect((await res.json()).error).toBe('ROSTER_TEACHER');
    expect((await remove(roster, 'guest@example.org')).status).toBe(404);
    expect((await remove(stranger, 'guest@example.org')).status).toBe(404);
  });

  it('lets an invited teacher remove themselves, and is refused for archived courses', async () => {
    await invite(roster, 'guest@example.org');
    expect((await remove(guest, 'guest@example.org')).status).toBe(204);
    expect((await guest.call('GET', `/api/courses/${COURSE_A}`)).status).toBe(404);
    const res = await remove(roster, 'guest@example.org', COURSE_OLD);
    expect(res.status).toBe(409);
    expect((await res.json()).error).toBe('ARCHIVED');
  });
});

describe('invited teachers have the rights of roster teachers', () => {
  beforeEach(async () => {
    await invite(roster, 'guest@example.org');
  });

  it('see the course in the list and its detail, with all teachers', async () => {
    const list = (await (await guest.call('GET', '/api/courses')).json()) as CourseListResponse;
    expect(list.courses.map((c) => c.id)).toEqual([COURSE_A]);
    expect(list.years).toHaveLength(1);
    const detail = (await (await guest.call('GET', `/api/courses/${COURSE_A}`)).json()) as CourseDetailResponse;
    expect(detail.teachers).toEqual([TEACHER_EMAIL, 'guest@example.org']);
    expect(detail.students).toHaveLength(2);
    expect((await stranger.call('GET', `/api/courses/${COURSE_A}`)).status).toBe(404);
    expect(((await (await stranger.call('GET', '/api/courses')).json()) as CourseListResponse).courses).toEqual([]);
    // A roster teacher still sees their own courses unchanged.
    expect(((await (await roster.call('GET', '/api/courses')).json()) as CourseListResponse).courses.map((c) => c.id)).toEqual([COURSE_A, COURSE_B, COURSE_OLD]);
  });

  it('assign a deck, reorder, start and use a course presentation, read participation and sign-in requests', async () => {
    await shareDeck(PILOT, guest); // assigning needs edit rights on the deck, whoever teaches the course
    expect((await guest.call('POST', `/api/courses/${COURSE_A}/decks`, { slug: PILOT })).status).toBe(201);
    expect((await guest.call('GET', `/api/courses/${COURSE_A}/decks`)).status).toBe(200);
    const started = await guest.call('POST', `/api/courses/${COURSE_A}/presentations`, { slug: PILOT });
    expect(started.status).toBe(201);
    const { id } = (await started.json()) as { id: number };
    // The roster teacher can reach the guest's presentation and the other way round.
    expect((await roster.call('GET', `/api/teacher/presentations/${id}/open-answers`)).status).toBe(200);
    expect((await stranger.call('GET', `/api/teacher/presentations/${id}/open-answers`)).status).toBe(404);
    expect((await guest.call('GET', `/api/courses/${COURSE_A}/participation`)).status).toBe(200);
    expect((await guest.call('GET', `/api/courses/${COURSE_A}/participation.csv`)).status).toBe(200);
    expect((await guest.call('GET', `/api/courses/${COURSE_A}/name-signin/requests`)).status).toBe(200);
    expect((await guest.call('PUT', `/api/courses/${COURSE_A}/name-signin/approval`, { required: true })).status).toBe(204);
    expect((await guest.call('POST', `/api/courses/${COURSE_A}/code`)).status).toBe(200);
    expect((await guest.call('POST', `/api/courses/${COURSE_A}/students/anna@example.org/revoke`)).status).toBe(204);
  });

  it('may open a presentation of the roster teacher after the lesson', async () => {
    await assignDeck(t.current().db, COURSE_A, PILOT, 1, 0);
    const { id } = (await (await roster.call('POST', `/api/courses/${COURSE_A}/presentations`, { slug: PILOT })).json()) as { id: number };
    expect((await guest.call('GET', `/api/teacher/presentations/${id}/open-answers`)).status).toBe(200);
  });

  it('may copy decks to another course they were invited to, but not to one they do not teach', async () => {
    await shareDeck(PILOT, guest); // copying is assigning: needs edit rights on the deck
    await assignDeck(t.current().db, COURSE_A, PILOT, 1, 0);
    const toForeign = await guest.call('POST', `/api/courses/${COURSE_A}/decks/copy`, { slugs: [PILOT], targets: [COURSE_B] });
    expect(toForeign.status).toBe(400); // guest is not invited to B
    await invite(roster, 'guest@example.org', COURSE_B);
    const ok = await guest.call('POST', `/api/courses/${COURSE_A}/decks/copy`, { slugs: [PILOT], targets: [COURSE_B] });
    expect(ok.status).toBe(200);
  });

  it('is still a non-teacher of other courses', async () => {
    expect((await guest.call('GET', `/api/courses/${COURSE_FOREIGN}`)).status).toBe(404);
    expect((await guest.call('GET', `/api/courses/${COURSE_B}`)).status).toBe(404);
  });
});

describe('deleting an archived school year', () => {
  it('works for an invited teacher and removes the invites of its courses', async () => {
    const db = t.current().db;
    await db`INSERT INTO course_teachers (course_id, teacher_email, added_by, added_at) VALUES (${COURSE_OLD}, 'guest@example.org', NULL, ${new Date()})`;
    expect((await stranger.call('POST', '/api/courses/years/delete', { yearId: '2001/02', confirm: '2001/02' })).status).toBe(404);
    const res = await guest.call('POST', '/api/courses/years/delete', { yearId: '2001/02', confirm: '2001/02' });
    expect(res.status).toBe(200);
    expect(await db<{ n: number }[]>`SELECT COUNT(*) AS n FROM course_teachers WHERE course_id = ${COURSE_OLD}`).toEqual([{ n: 0 }]);
  });
});
