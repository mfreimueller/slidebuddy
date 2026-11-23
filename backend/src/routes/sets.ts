import { Hono } from 'hono';
import { z } from 'zod';
import { getDb } from '../db/connection.js';
import { AppError } from '../errors.js';
import { importSchema, withIds, MAX_EXERCISES } from '../lib/exercises.js';
import { parseJson, parseId } from '../lib/http.js';
import {
  createSet,
  deleteSet,
  getSet,
  listSets,
  requireSetAccess,
  updateSetMeta,
  writeExercises,
} from '../lib/sets.js';
import { teacherAuth, type TeacherVariables } from '../middleware/teacher_auth.js';

export const sets = new Hono<{ Variables: TeacherVariables }>();
sets.use('*', teacherAuth);

const nameMode = z.enum(['named', 'anonymous']);
const createSchema = z.object({
  title: z.string().trim().min(1).max(120),
  nameMode: nameMode.default('named'),
});
const patchSchema = z
  .object({
    title: z.string().trim().min(1).max(120).optional(),
    nameMode: nameMode.optional(),
  })
  .refine((v) => v.title !== undefined || v.nameMode !== undefined, 'nothing to update');

sets.get('/', async (c) => {
  return c.json({ sets: await listSets(getDb(), c.get('teacher').id) });
});

sets.post('/', async (c) => {
  const { title, nameMode } = await parseJson(c, createSchema);
  const set = await createSet(getDb(), c.get('teacher').id, title, nameMode);
  return c.json({ set }, 201);
});

sets.get('/:id', async (c) => {
  const set = await requireSetAccess(getDb(), c.get('teacher').id, parseId(c.req.param('id')));
  return c.json({ set });
});

sets.patch('/:id', async (c) => {
  const db = getDb();
  const id = parseId(c.req.param('id'));
  await requireSetAccess(db, c.get('teacher').id, id);
  const body = await parseJson(c, patchSchema);
  await updateSetMeta(db, id, body);
  return c.json({ set: await getSet(db, id) });
});

sets.delete('/:id', async (c) => {
  const db = getDb();
  const id = parseId(c.req.param('id'));
  await requireSetAccess(db, c.get('teacher').id, id);
  await deleteSet(db, id);
  return c.json({ ok: true });
});

// Import file: { "exercises": [ { type: "mc" | "text" | "parsons", ... } ], "mode": "replace" | "append" }.
// All or nothing: one bad exercise must not leave half a file behind (validation happens before writing).
sets.post('/:id/import', async (c) => {
  const db = getDb();
  const id = parseId(c.req.param('id'));
  const set = await requireSetAccess(db, c.get('teacher').id, id);
  const { exercises: incoming, mode } = await parseJson(c, importSchema);

  const added = withIds(incoming);
  const next = mode === 'append' ? [...set.exercises, ...added] : added;
  await writeExercises(db, id, next);
  return c.json({ imported: added.length, set: await getSet(db, id) }, 201);
});

const orderSchema = z.object({
  exerciseIds: z.array(z.string().min(1).max(40)).min(1).max(MAX_EXERCISES),
});

sets.put('/:id/order', async (c) => {
  const db = getDb();
  const id = parseId(c.req.param('id'));
  const set = await requireSetAccess(db, c.get('teacher').id, id);
  const { exerciseIds } = await parseJson(c, orderSchema);

  const current = set.exercises.map((e) => e.id).sort();
  const wanted = [...exerciseIds].sort();
  if (current.length !== wanted.length || current.some((eid, i) => eid !== wanted[i])) {
    throw new AppError(400, 'VALIDATION', 'exerciseIds must list every exercise of the set exactly once.');
  }
  const byId = new Map(set.exercises.map((e) => [e.id, e]));
  await writeExercises(db, id, exerciseIds.map((eid) => byId.get(eid)!));
  return c.json({ set: await getSet(db, id) });
});

sets.delete('/:id/exercises/:exerciseId', async (c) => {
  const db = getDb();
  const id = parseId(c.req.param('id'));
  const set = await requireSetAccess(db, c.get('teacher').id, id);
  const exerciseId = c.req.param('exerciseId');
  const next = set.exercises.filter((e) => e.id !== exerciseId);
  if (next.length === set.exercises.length) {
    throw new AppError(404, 'NOT_FOUND', 'Exercise not found.');
  }
  await writeExercises(db, id, next);
  return c.json({ set: await getSet(db, id) });
});
