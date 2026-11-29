import { mkdirSync, mkdtempSync, rmSync, utimesSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterAll, describe, expect, it } from 'vitest';
import { JsonRosterSource } from '../src/lib/roster/json_source.js';

const tmpDirs: string[] = [];
afterAll(() => tmpDirs.forEach((d) => rmSync(d, { recursive: true, force: true })));

function tmp(): string {
  const d = mkdtempSync(path.join(tmpdir(), 'roster-'));
  tmpDirs.push(d);
  return d;
}

const ID_A = '0b6f2c1e-6d0a-4c43-9b5e-3f1a2d8e7c10';
const ID_B = '5d1e9a42-8c37-4f0b-a6d2-91e4b7c3f8a5';

function course(over: Record<string, unknown> = {}) {
  return {
    id: ID_A,
    schoolYear: { id: '2026/27', startsOn: '2026-09-07', endsOn: '2027-07-02' },
    class: '3EHIF',
    subject: 'POS 3xHIF',
    name: 'POS 3EHIF',
    teachers: ['teacher@example.org'],
    students: [
      { email: 'zoe@example.org', name: 'Zoe Zeller' },
      { email: 'anna@example.org', name: 'Ärger Anna' },
    ],
    ...over,
  };
}

function put(dir: string, file: string, content: unknown, mtime?: number) {
  const p = path.join(dir, file);
  mkdirSync(path.dirname(p), { recursive: true });
  writeFileSync(p, typeof content === 'string' ? content : JSON.stringify(content));
  if (mtime) utimesSync(p, mtime, mtime);
}

describe('JsonRosterSource', () => {
  it('loads a valid file', async () => {
    const dir = tmp();
    put(dir, 'a.json', course());
    const l = await new JsonRosterSource(dir).reload();
    expect(l.errors).toEqual([]);
    expect(l.years).toEqual([{ id: '2026/27', startsOn: '2026-09-07', endsOn: '2027-07-02' }]);
    expect(l.courses).toHaveLength(1);
    expect(l.courses[0]!).toMatchObject({ id: ID_A, className: '3EHIF', schoolYearId: '2026/27', name: 'POS 3EHIF' });
  });

  it('scans nested folders and ignores other files', async () => {
    const dir = tmp();
    put(dir, '2026-27/deep/a.json', course());
    put(dir, 'notes.txt', 'hello');
    const l = await new JsonRosterSource(dir).reload();
    expect(l.courses.map((c) => c.id)).toEqual([ID_A]);
    expect(l.errors).toEqual([]);
  });

  it('normalises emails and sorts students by name (de)', async () => {
    const dir = tmp();
    put(dir, 'a.json', course({ teachers: [' Teacher@Example.ORG '], students: [{ email: ' Zoe@Example.org', name: 'Zoe' }, { email: 'a@example.org', name: 'Ärger' }] }));
    const c = (await new JsonRosterSource(dir).reload()).courses[0]!;
    expect(c.teachers).toEqual(['teacher@example.org']);
    expect(c.students.map((s) => s.email)).toEqual(['a@example.org', 'zoe@example.org']);
  });

  it('sorts students by lastName, falling back to name', async () => {
    const dir = tmp();
    put(
      dir,
      'a.json',
      course({
        students: [
          { email: 'c@example.org', name: 'Anna Zeller', lastName: 'Zeller' },
          { email: 'b@example.org', name: 'Ben Müller', lastName: 'Müller' },
          { email: 'a@example.org', name: 'Ärger Anna' },
        ],
      }),
    );
    const c = (await new JsonRosterSource(dir).reload()).courses[0]!;
    expect(c.students.map((s) => s.email)).toEqual(['a@example.org', 'b@example.org', 'c@example.org']);
    expect(c.students[1]!.lastName).toBe('Müller');
  });

  it('rejects duplicate student emails within a course', async () => {
    const dir = tmp();
    put(dir, 'a.json', course({ students: [{ email: 'x@example.org', name: 'X' }, { email: 'X@example.org', name: 'Y' }] }));
    const l = await new JsonRosterSource(dir).reload();
    expect(l.courses).toEqual([]);
    expect(l.errors[0]!.file).toBe('a.json');
    expect(l.errors[0]!.message).toMatch(/duplicate student email x@example.org/);
  });

  it('reports invalid content without throwing', async () => {
    const dir = tmp();
    put(dir, 'bad.json', course({ id: 'nope', teachers: [], schoolYear: { id: '2026-27', startsOn: '2027-01-01', endsOn: '2026-01-01' } }));
    put(dir, 'worse.json', '{ not json');
    const l = await new JsonRosterSource(dir).reload();
    expect(l.courses).toEqual([]);
    expect(l.errors.map((e) => e.file)).toEqual(['bad.json', 'worse.json']);
    expect(l.errors[0]!.message).toMatch(/id: .*schoolYear\.id.*teachers:/);
    expect(l.errors[1]!.message).toMatch(/Invalid JSON/);
  });

  it('flags a duplicate course id on the later file', async () => {
    const dir = tmp();
    put(dir, 'a.json', course());
    put(dir, 'b.json', course({ name: 'Copy' }));
    const l = await new JsonRosterSource(dir).reload();
    expect(l.courses.map((c) => c.name)).toEqual(['POS 3EHIF']);
    expect(l.errors).toHaveLength(1);
    expect(l.errors[0]!).toMatchObject({ file: 'b.json' });
    expect(l.errors[0]!.message).toContain('a.json');
  });

  it('flags files that disagree on the dates of a school year and excludes them', async () => {
    const dir = tmp();
    put(dir, 'a.json', course());
    put(dir, 'b.json', course({ id: ID_B, class: '3AHIF', schoolYear: { id: '2026/27', startsOn: '2026-09-08', endsOn: '2027-07-02' } }));
    const l = await new JsonRosterSource(dir).reload();
    expect(l.courses.map((c) => c.id)).toEqual([ID_A]);
    expect(l.errors).toHaveLength(1);
    expect(l.errors[0]!).toMatchObject({ file: 'b.json' });
    expect(l.errors[0]!.message).toMatch(/2026\/27/);
  });

  it('keeps the last good version of a broken file and still reports the error', async () => {
    const dir = tmp();
    put(dir, 'a.json', course());
    const roster = new JsonRosterSource(dir);
    await roster.reload();
    put(dir, 'a.json', '{ broken');
    const l = await roster.reload();
    expect(l.courses.map((c) => c.id)).toEqual([ID_A]);
    expect(l.errors).toHaveLength(1);
    expect(l.errors[0]!.file).toBe('a.json');
    // fixing the file clears the error and serves the new content
    put(dir, 'a.json', course({ name: 'Renamed' }));
    const fixed = await roster.reload();
    expect(fixed.errors).toEqual([]);
    expect(fixed.courses[0]!.name).toBe('Renamed');
  });

  it('drops a course whose file was deleted', async () => {
    const dir = tmp();
    put(dir, 'a.json', course());
    const roster = new JsonRosterSource(dir);
    await roster.reload();
    rmSync(path.join(dir, 'a.json'));
    expect((await roster.reload()).courses).toEqual([]);
  });

  it('reloadIfChanged picks up edits and skips when nothing changed', async () => {
    const dir = tmp();
    put(dir, 'a.json', course(), 1_700_000_000);
    const roster = new JsonRosterSource(dir);
    const first = await roster.reloadIfChanged();
    expect(first.courses).toHaveLength(1);

    const same = await roster.reloadIfChanged();
    expect(same.loadedAt).toBe(first.loadedAt);

    await new Promise((r) => setTimeout(r, 5));
    put(dir, 'a.json', course({ name: 'Edited' }), 1_700_000_100);
    const edited = await roster.reloadIfChanged();
    expect(edited.courses[0]!.name).toBe('Edited');
    expect(edited.loadedAt).not.toBe(first.loadedAt);

    put(dir, 'b.json', course({ id: ID_B, class: '3AHIF' }));
    expect((await roster.reloadIfChanged()).courses).toHaveLength(2);

    // reload() always rescans
    await new Promise((r) => setTimeout(r, 5));
    expect((await roster.reload()).loadedAt).not.toBe(edited.loadedAt);
  });

  it('serialises concurrent reloads', async () => {
    const dir = tmp();
    put(dir, 'a.json', course());
    const roster = new JsonRosterSource(dir);
    const [a, b] = await Promise.all([roster.reload(), roster.reload()]);
    expect(a.courses).toEqual(b.courses);
  });

  it('hides courses of an excluded year everywhere', async () => {
    const dir = tmp();
    put(dir, 'a.json', course());
    put(dir, 'b.json', course({ id: ID_B, class: '2AHIF', schoolYear: { id: '2025/26', startsOn: '2025-09-01', endsOn: '2026-07-03' }, name: 'Old' }));
    const deleted = new Set<string>();
    const roster = new JsonRosterSource(dir, { isYearExcluded: (y) => deleted.has(y) });
    await roster.reload();
    expect(roster.listing().years.map((y) => y.id)).toEqual(['2026/27', '2025/26']);

    deleted.add('2025/26');
    const l = roster.listing();
    expect(l.courses.map((c) => c.id)).toEqual([ID_A]);
    expect(l.years.map((y) => y.id)).toEqual(['2026/27']);
    expect(roster.course(ID_B)).toBeNull();
    expect(roster.coursesOfTeacher('teacher@example.org').map((c) => c.id)).toEqual([ID_A]);
    expect(roster.coursesOfStudent('zoe@example.org').map((c) => c.id)).toEqual([ID_A]);
  });

  it('looks courses up by id, teacher and student (case-insensitive)', async () => {
    const dir = tmp();
    put(dir, 'a.json', course({ teachers: ['t1@example.org'] }));
    put(dir, 'b.json', course({ id: ID_B, class: '3AHIF', teachers: ['t1@example.org', 't2@example.org'], students: [{ email: 'zoe@example.org', name: 'Zoe' }] }));
    const roster = new JsonRosterSource(dir);
    await roster.reload();
    expect(roster.course(ID_B)?.className).toBe('3AHIF');
    expect(roster.course('unknown')).toBeNull();
    expect(roster.coursesOfTeacher('T1@Example.org')).toHaveLength(2);
    expect(roster.coursesOfTeacher('t2@example.org').map((c) => c.id)).toEqual([ID_B]);
    expect(roster.coursesOfTeacher('nobody@example.org')).toEqual([]);
    expect(roster.coursesOfStudent('ZOE@example.org')).toHaveLength(2);
    expect(roster.coursesOfStudent('anna@example.org').map((c) => c.id)).toEqual([ID_A]);
  });

  it('sorts years newest first', async () => {
    const dir = tmp();
    put(dir, 'a.json', course({ schoolYear: { id: '2025/26', startsOn: '2025-09-01', endsOn: '2026-07-03' } }));
    put(dir, 'b.json', course({ id: ID_B }));
    const l = await new JsonRosterSource(dir).reload();
    expect(l.years.map((y) => y.id)).toEqual(['2026/27', '2025/26']);
  });

  it('serves an empty listing for an empty or missing folder', async () => {
    const empty = await new JsonRosterSource(tmp()).reload();
    expect(empty).toMatchObject({ years: [], courses: [], errors: [] });

    const missing = await new JsonRosterSource(path.join(tmp(), 'nope')).reload();
    expect(missing.courses).toEqual([]);
    expect(missing.errors).toHaveLength(1);
    expect(missing.errors[0]!.file).toBe('.');
  });

  it('loads the example fixtures', async () => {
    const l = await new JsonRosterSource(path.resolve('fixtures/roster')).reload();
    expect(l.errors).toEqual([]);
    expect(l.courses.map((c) => c.className).sort()).toEqual(['3AHIF', '3EHIF']);
  });
});
