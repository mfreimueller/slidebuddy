import { randomBytes } from 'node:crypto';
import { z } from 'zod';

// The exercise schemas are the single source of truth for the JSON stored on a set,
// the import format and (from phase 4) the graders. Adding a type means: a schema here,
// a grader/aggregator, and a student renderer + dashboard widget.

const title = z.string().trim().min(1).max(120);

const mcExercise = z.object({
  type: z.literal('mc'),
  title,
  question: z.string().trim().min(1).max(2000),
  options: z.array(z.string().trim().min(1).max(300)).min(2).max(8),
  correctIndex: z.number().int().min(0),
});

const textExercise = z.object({
  type: z.literal('text'),
  title,
  prompt: z.string().trim().min(1).max(2000),
  accepted: z.array(z.string().trim().min(1).max(300)).min(1).max(20),
  caseSensitive: z.boolean().default(false),
});

// Same line rules as ParsonXam: one line, no leading whitespace (indent is its own field).
const parsonsLine = z.object({
  code: z
    .string()
    .transform((s) => s.trimEnd())
    .pipe(
      z
        .string()
        .min(1)
        .max(200)
        .refine((s) => !/[\r\n]/.test(s), 'must be a single line')
        .refine((s) => s === s.trimStart(), 'use the indent field instead of leading spaces')
    ),
  indent: z.number().int().min(0).max(6).default(0),
});

const parsonsExercise = z.object({
  type: z.literal('parsons'),
  title,
  description: z.string().trim().max(2000).default(''),
  solution: z.array(parsonsLine).min(2).max(30),
  redHerrings: z.array(parsonsLine).max(10).default([]),
});

// Never graded: students write a free-form answer (input 'text') or just tap Done ('none').
const openExercise = z.object({
  type: z.literal('open'),
  title,
  prompt: z.string().trim().min(1).max(2000),
  input: z.enum(['text', 'none']).default('text'),
  placeholder: z.string().trim().min(1).max(120).optional(),
});

export const exerciseSchema = z
  .discriminatedUnion('type', [mcExercise, textExercise, parsonsExercise, openExercise])
  .superRefine((v, ctx) => {
    if (v.type === 'open') {
      if (v.input === 'none' && v.placeholder !== undefined) {
        ctx.addIssue({ code: 'custom', path: ['placeholder'], message: 'only allowed with input "text"' });
      }
      return;
    }
    if (v.type !== 'mc') return;
    if (v.correctIndex >= v.options.length) {
      ctx.addIssue({ code: 'custom', path: ['correctIndex'], message: 'must point at one of the options' });
    }
    if (new Set(v.options).size !== v.options.length) {
      ctx.addIssue({ code: 'custom', path: ['options'], message: 'options must be distinct' });
    }
  });

export const MAX_EXERCISES = 50;

export const importSchema = z.object({
  exercises: z.array(exerciseSchema).min(1).max(MAX_EXERCISES),
  mode: z.enum(['replace', 'append']).default('replace'),
});

export type ExerciseInput = z.infer<typeof exerciseSchema>;
export type Exercise = ExerciseInput & { id: string };
export type McExercise = Extract<Exercise, { type: 'mc' }>;
export type TextExercise = Extract<Exercise, { type: 'text' }>;
export type ParsonsExercise = Extract<Exercise, { type: 'parsons' }>;
export type OpenExercise = Extract<Exercise, { type: 'open' }>;

// 12 URL-safe characters, random: carries no information about order or correctness.
export function newExerciseId(): string {
  return randomBytes(9).toString('base64url');
}

export function withIds(exercises: ExerciseInput[]): Exercise[] {
  return exercises.map((e) => ({ ...e, id: newExerciseId() }));
}

/** The comparison form for text answers: trimmed, single spaces, case-folded by default. */
export function normaliseTextAnswer(value: string, caseSensitive = false): string {
  const collapsed = value.trim().replace(/\s+/g, ' ');
  return caseSensitive ? collapsed : collapsed.toLowerCase();
}
