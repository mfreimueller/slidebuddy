import { describe, it, expect } from 'vitest';
import { exerciseSchema, withIds, type Exercise, type ParsonsExercise } from '../src/lib/exercises.js';
import {
  aggregate,
  answerSchema,
  grade,
  isCorrect,
  parsonsLines,
  publicView,
} from '../src/lib/grading.js';
import { exerciseSeed } from '../src/lib/public_ids.js';

const [mc, text, parsons] = withIds([
  exerciseSchema.parse({
    type: 'mc',
    title: 'Loop range',
    question: 'Which line prints 0, 1, 2?',
    options: ['for i in range(3):', 'for i in range(1, 3):', 'for i in range(2):'],
    correctIndex: 0,
  }),
  exerciseSchema.parse({
    type: 'text',
    title: 'HTTP verb',
    prompt: 'Which verb creates a resource?',
    accepted: ['POST', 'POST request'],
  }),
  exerciseSchema.parse({
    type: 'parsons',
    title: 'Sum',
    description: 'Sum 1..n',
    solution: [
      { code: 'n = int(input())', indent: 0 },
      { code: 'total = 0', indent: 0 },
      { code: 'for i in range(1, n + 1):', indent: 0 },
      { code: 'total += i', indent: 1 },
      { code: 'print(total)', indent: 0 },
    ],
    redHerrings: [{ code: 'for i in range(n):', indent: 0 }],
  }),
]) as [Exercise, Exercise, ParsonsExercise];

const SECRET = 'a'.repeat(64);
const seed = exerciseSeed(SECRET, parsons.id);

/** The order that reproduces the solution, expressed in public line ids. */
function solutionOrder(): string[] {
  const lines = parsonsLines(parsons, seed);
  return parsons.solution.map((want) => lines.find((l) => l.code === want.code && l.indent === want.indent)!.id);
}

describe('publicView', () => {
  it('never leaks mc correctIndex or text accepted answers', () => {
    const mcView = publicView(mc, seed, 'pub');
    expect(mcView).not.toHaveProperty('correctIndex');
    const textView = publicView(text, seed, 'pub');
    expect(textView).not.toHaveProperty('accepted');
    expect(textView).not.toHaveProperty('caseSensitive');
  });

  it('shuffles parsons lines deterministically and hides the solution', () => {
    const a = publicView(parsons, seed, 'pub');
    const b = publicView(parsons, exerciseSeed(SECRET, parsons.id), 'pub');
    expect(a).toEqual(b);
    expect(a.type === 'parsons' && a.lines).toHaveLength(6);
    expect(a).not.toHaveProperty('solution');
    expect(a).not.toHaveProperty('redHerrings');
    // Different session → different order (probabilistically; fixed seeds make it deterministic).
    const other = parsonsLines(parsons, exerciseSeed('b'.repeat(64), parsons.id));
    expect(other.map((l) => l.code)).not.toEqual(parsonsLines(parsons, seed).map((l) => l.code));
  });
});

describe('grade', () => {
  it('mc: only the correct option scores 1', () => {
    expect(grade(mc, { type: 'mc', choice: 0 }, seed)).toBe(1);
    expect(grade(mc, { type: 'mc', choice: 1 }, seed)).toBe(0);
    expect(() => grade(mc, { type: 'mc', choice: 9 }, seed)).toThrowError(/choice/);
  });

  it('text: normalized comparison against the accepted set', () => {
    expect(grade(text, { type: 'text', answer: '  post ' }, seed)).toBe(1);
    expect(grade(text, { type: 'text', answer: 'POST   REQUEST' }, seed)).toBe(1);
    expect(grade(text, { type: 'text', answer: 'GET' }, seed)).toBe(0);
  });

  it('parsons: perfect order scores 1, partial orders score the slot share', () => {
    const order = solutionOrder();
    expect(grade(parsons, { type: 'parsons', order }, seed)).toBe(1);
    const swapped = [...order];
    [swapped[0], swapped[1]] = [swapped[1]!, swapped[0]!];
    expect(grade(parsons, { type: 'parsons', order: swapped }, seed)).toBeCloseTo(3 / 5);
  });

  it('parsons: red herrings fail their slot and unknown/repeated ids are rejected', () => {
    const lines = parsonsLines(parsons, seed);
    const herring = lines.find((l) => l.code === 'for i in range(n):')!;
    const order = solutionOrder();
    order[2] = herring.id;
    expect(grade(parsons, { type: 'parsons', order }, seed)).toBeCloseTo(4 / 5);
    expect(() => grade(parsons, { type: 'parsons', order: ['99'] }, seed)).toThrowError(/order/);
    expect(() => grade(parsons, { type: 'parsons', order: [order[0]!, order[0]!] }, seed)).toThrowError(/order/);
  });

  it('rejects a payload of the wrong type', () => {
    expect(() => grade(mc, { type: 'text', answer: 'x' }, seed)).toThrowError(/type/);
  });
});

describe('answerSchema', () => {
  it('accepts the three payload shapes and rejects junk', () => {
    expect(answerSchema.safeParse({ type: 'mc', choice: 0 }).success).toBe(true);
    expect(answerSchema.safeParse({ type: 'text', answer: 'POST' }).success).toBe(true);
    expect(answerSchema.safeParse({ type: 'parsons', order: ['0', '1'] }).success).toBe(true);
    expect(answerSchema.safeParse({ type: 'mc', choice: -1 }).success).toBe(false);
    expect(answerSchema.safeParse({ type: 'text', answer: '  ' }).success).toBe(false);
    expect(answerSchema.safeParse({ type: 'parsons', order: [] }).success).toBe(false);
    expect(answerSchema.safeParse({ type: 'quiz' }).success).toBe(false);
  });
});

describe('aggregate', () => {
  it('mc: counts per option and marks the correct one', () => {
    const dist = aggregate(mc, [
      { payload: { type: 'mc', choice: 0 }, score: 1 },
      { payload: { type: 'mc', choice: 0 }, score: 1 },
      { payload: { type: 'mc', choice: 2 }, score: 0 },
    ]);
    expect(dist).toEqual({
      kind: 'mc',
      options: [
        { text: 'for i in range(3):', count: 2, correct: true },
        { text: 'for i in range(1, 3):', count: 0, correct: false },
        { text: 'for i in range(2):', count: 1, correct: false },
      ],
    });
  });

  it('text: groups normalized answers, biggest first', () => {
    const dist = aggregate(text, [
      { payload: { type: 'text', answer: 'POST' }, score: 1 },
      { payload: { type: 'text', answer: ' post ' }, score: 1 },
      { payload: { type: 'text', answer: 'GET' }, score: 0 },
    ]);
    expect(dist.kind).toBe('text');
    if (dist.kind !== 'text') return;
    expect(dist.correctCount).toBe(2);
    expect(dist.wrongCount).toBe(1);
    expect(dist.groups[0]).toMatchObject({ count: 2, correct: true });
    expect(dist.groups).toHaveLength(2);
  });

  it('text: case and whitespace variants share one group, shown with the most frequent spelling', () => {
    const dist = aggregate(text, [
      { payload: { type: 'text', answer: 'Post' }, score: 1 },
      { payload: { type: 'text', answer: 'POST' }, score: 1 },
      { payload: { type: 'text', answer: ' post  ' }, score: 1 },
      { payload: { type: 'text', answer: 'POST' }, score: 1 },
      { payload: { type: 'text', answer: 'get   it' }, score: 0 },
      { payload: { type: 'text', answer: 'Get It' }, score: 0 },
    ]);
    if (dist.kind !== 'text') throw new Error('expected text');
    expect(dist.groups).toEqual([
      { answer: 'POST', count: 4, correct: true },
      { answer: 'get it', count: 2, correct: false },
    ]);
  });

  it('parsons: correct count and average score', () => {
    const dist = aggregate(parsons, [
      { payload: { type: 'parsons', order: ['0'] }, score: 1 },
      { payload: { type: 'parsons', order: ['1'] }, score: 0.6 },
    ]);
    expect(dist).toEqual({ kind: 'parsons', correctCount: 1, averageScore: 0.8 });
    expect(aggregate(parsons, [])).toEqual({ kind: 'parsons', correctCount: 0, averageScore: 0 });
  });
});

describe('isCorrect', () => {
  it('treats only full scores as correct', () => {
    expect(isCorrect(1)).toBe(true);
    expect(isCorrect(0.99)).toBe(false);
    expect(isCorrect(0)).toBe(false);
  });
});
