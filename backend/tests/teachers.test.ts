import { describe, it, expect } from 'vitest';
import { addTeacher, normaliseEmail } from '../src/lib/teachers.js';
import { useTestDb } from './helpers.js';

const t = useTestDb();

describe('normaliseEmail', () => {
  it('trims and lowercases', () => {
    expect(normaliseEmail('  Michael@School.EDU ')).toBe('michael@school.edu');
  });
});

describe('addTeacher', () => {
  it('creates a teacher with a normalised email', async () => {
    const { created, teacher } = await addTeacher(t.current().db, ' Anna@School.edu ', ' Anna Weber ');
    expect(created).toBe(true);
    expect(teacher.email).toBe('anna@school.edu');
    expect(teacher.displayName).toBe('Anna Weber');
  });

  it('is idempotent for the same address in any casing', async () => {
    const first = await addTeacher(t.current().db, 'bert@school.edu', 'Bert');
    const again = await addTeacher(t.current().db, ' BERT@school.edu ', 'Bert Again');
    expect(again.created).toBe(false);
    expect(again.teacher.id).toBe(first.teacher.id);
    expect(again.teacher.displayName).toBe('Bert');
  });
});
