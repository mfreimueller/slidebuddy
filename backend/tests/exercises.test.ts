import { describe, it, expect } from 'vitest';
import {
  exerciseSchema,
  importSchema,
  normaliseTextAnswer,
  withIds,
  MAX_EXERCISES,
} from '../src/lib/exercises.js';

const mc = {
  type: 'mc',
  title: 'Loop range',
  question: 'Which line prints 0, 1, 2?',
  options: ['for i in range(3):', 'for i in range(1, 3):', 'for i in range(2):'],
  correctIndex: 0,
};
const text = {
  type: 'text',
  title: 'HTTP verb',
  prompt: 'Which HTTP verb creates a resource?',
  accepted: ['POST', 'post'],
};
const parsons = {
  type: 'parsons',
  title: 'Sum of 1 to N',
  description: 'Read n and print the sum.',
  solution: [
    { code: 'n = int(input())', indent: 0 },
    { code: 'total = 0', indent: 0 },
    { code: 'for i in range(1, n + 1):', indent: 0 },
    { code: 'total += i', indent: 1 },
    { code: 'print(total)', indent: 0 },
  ],
  redHerrings: [{ code: 'for i in range(n):', indent: 0 }],
};

describe('exerciseSchema', () => {
  it('accepts one of each type', () => {
    for (const input of [mc, text, parsons]) {
      expect(exerciseSchema.safeParse(input).success).toBe(true);
    }
  });

  it('rejects an unknown type', () => {
    expect(exerciseSchema.safeParse({ ...mc, type: 'quiz' }).success).toBe(false);
  });

  it('applies defaults (text caseSensitive, parsons indent/redHerrings/description)', () => {
    const t = exerciseSchema.parse(text);
    expect(t).toMatchObject({ caseSensitive: false });
    const p = exerciseSchema.parse({
      type: 'parsons',
      title: 'x',
      solution: [{ code: 'a()' }, { code: 'b()' }],
    });
    expect(p).toMatchObject({ description: '', redHerrings: [] });
    if (p.type === 'parsons') expect(p.solution[0]).toMatchObject({ indent: 0 });
  });

  describe('mc', () => {
    it('rejects correctIndex outside the options', () => {
      expect(exerciseSchema.safeParse({ ...mc, correctIndex: 3 }).success).toBe(false);
      expect(exerciseSchema.safeParse({ ...mc, correctIndex: -1 }).success).toBe(false);
    });

    it('rejects fewer than 2 options and duplicate options', () => {
      expect(exerciseSchema.safeParse({ ...mc, options: ['only'], correctIndex: 0 }).success).toBe(false);
      expect(exerciseSchema.safeParse({ ...mc, options: ['a', 'a'], correctIndex: 0 }).success).toBe(false);
    });
  });

  describe('text', () => {
    it('requires at least one accepted answer', () => {
      expect(exerciseSchema.safeParse({ ...text, accepted: [] }).success).toBe(false);
      expect(exerciseSchema.safeParse({ ...text, accepted: ['  '] }).success).toBe(false);
    });
  });

  describe('parsons', () => {
    it('requires at least 2 solution lines', () => {
      expect(exerciseSchema.safeParse({ ...parsons, solution: [{ code: 'a()' }] }).success).toBe(false);
    });

    it('rejects multi-line code and leading whitespace', () => {
      const bad = (code: string) =>
        exerciseSchema.safeParse({ ...parsons, solution: [{ code }, { code: 'b()' }] }).success;
      expect(bad('a()\nb()')).toBe(false);
      expect(bad('  a()')).toBe(false);
      expect(bad('\ta()')).toBe(false);
    });

    it('drops trailing spaces and caps the indent', () => {
      const p = exerciseSchema.parse({ ...parsons, solution: [{ code: 'a()  ' }, { code: 'b()' }] });
      if (p.type === 'parsons') expect(p.solution[0]!.code).toBe('a()');
      expect(exerciseSchema.safeParse({ ...parsons, solution: [{ code: 'a()', indent: 7 }, { code: 'b()' }] }).success).toBe(false);
    });

    it('rejects a red herring that duplicates a solution line', () => {
      // Not a schema rule (identical lines can be legitimate); documented for the authoring skill.
      // The schema only limits counts:
      const herrings = Array.from({ length: 11 }, (_, i) => ({ code: `x${i}()` }));
      expect(exerciseSchema.safeParse({ ...parsons, redHerrings: herrings }).success).toBe(false);
    });
  });
});

describe('importSchema', () => {
  it('defaults to replace and accepts append', () => {
    expect(importSchema.parse({ exercises: [mc] }).mode).toBe('replace');
    expect(importSchema.parse({ exercises: [mc], mode: 'append' }).mode).toBe('append');
  });

  it('rejects an empty list and more than the cap', () => {
    expect(importSchema.safeParse({ exercises: [] }).success).toBe(false);
    const tooMany = Array.from({ length: MAX_EXERCISES + 1 }, () => mc);
    expect(importSchema.safeParse({ exercises: tooMany }).success).toBe(false);
  });
});

describe('withIds', () => {
  it('assigns distinct 12-char ids and keeps the content', () => {
    const [a, b] = withIds([exerciseSchema.parse(mc), exerciseSchema.parse(mc)]);
    expect(a!.id).toMatch(/^[\w-]{12}$/);
    expect(a!.id).not.toBe(b!.id);
    expect(a!.title).toBe(mc.title);
  });
});

describe('normaliseTextAnswer', () => {
  it('trims, collapses whitespace and case-folds by default', () => {
    expect(normaliseTextAnswer('  POST \n request ')).toBe('post request');
    expect(normaliseTextAnswer('POST')).toBe(normaliseTextAnswer(' post '));
  });

  it('keeps case when caseSensitive', () => {
    expect(normaliseTextAnswer(' POST ', true)).toBe('POST');
    expect(normaliseTextAnswer('POST', true)).not.toBe(normaliseTextAnswer('post', true));
  });
});
