import { beforeAll, describe, expect, it } from 'vitest';
import { app } from '../src/app.js';
import type { RenderedDeck } from '../src/lib/decks/parse.js';
import type { PresentationListItem } from '../src/lib/api_types.js';
import { useTestDb, type TestTeacher } from './helpers.js';
import { PILOT, newTeacher, sharePilot, startPresentation, usePilotDeck } from './live_helpers.js';

const t = useTestDb();
let deck: RenderedDeck;
let teacher: TestTeacher;
let other: TestTeacher;

beforeAll(async () => {
  deck = await usePilotDeck();
  teacher = await newTeacher(t.current().db, 'list-a@example.com');
  other = await newTeacher(t.current().db, 'list-b@example.com');
  await sharePilot(teacher, other);
});

const list = async (who: TestTeacher) =>
  ((await (await who.call('GET', '/api/teacher/presentations')).json()) as { presentations: PresentationListItem[] }).presentations;

describe('GET /api/teacher/presentations', () => {
  it('lists the own running presentations with title and live code, newest first', async () => {
    const first = await startPresentation(teacher);
    const second = await startPresentation(teacher);
    await startPresentation(other);
    const mine = await list(teacher);
    expect(mine.map((p) => p.id)).toEqual([second.id, first.id]);
    expect(mine[0]).toMatchObject({ deckSlug: PILOT, liveCode: second.liveCode, title: deck.title });
  });

  it('does not leak other teachers presentations', async () => {
    const mine = await startPresentation(teacher);
    expect((await list(other)).some((p) => p.id === mine.id)).toBe(false);
  });

  it('requires a teacher session', async () => {
    const res = await app.request('/api/teacher/presentations');
    expect(res.status).toBe(401);
  });
});
