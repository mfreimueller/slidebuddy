import { z } from 'zod';
import { AppError } from '../errors.js';
import {
  normaliseTextAnswer,
  type Exercise,
  type ParsonsExercise,
} from './exercises.js';
import type { ExerciseSolution } from './api_types.js';
import { shuffled } from './shuffle.js';

// The grading registry. Adding an exercise type means: a schema in exercises.ts,
// an answer schema + grade + aggregate + publicView case here, and UI renderers.

const mcAnswer = z.object({ type: z.literal('mc'), choice: z.number().int().min(0) });
const textAnswer = z.object({ type: z.literal('text'), answer: z.string().trim().min(1).max(300) });
const parsonsAnswer = z.object({ type: z.literal('parsons'), order: z.array(z.string().max(8)).min(1).max(40) });

// Exactly one of text/done, matching the exercise's input: checked in grade (needs the exercise).
// CRLF becomes LF so a Windows browser and a phone store the same text.
const openAnswer = z.object({
  type: z.literal('open'),
  text: z
    .string()
    .transform((s) => s.replace(/\r\n?/g, '\n').trim())
    .pipe(z.string().min(1).max(2000))
    .optional(),
  done: z.literal(true).optional(),
});

export const answerSchema = z.discriminatedUnion('type', [mcAnswer, textAnswer, parsonsAnswer, openAnswer]);
export type AnswerPayload = z.infer<typeof answerSchema>;

export interface PublicLine {
  id: string;
  code: string;
  indent: number;
}

export type PublicExercise =
  | { id: string; type: 'mc'; title: string; question: string; options: string[] }
  | { id: string; type: 'text'; title: string; prompt: string }
  | { id: string; type: 'parsons'; title: string; description: string; lines: PublicLine[] }
  | { id: string; type: 'open'; title: string; prompt: string; input: 'text' | 'none'; placeholder?: string };

/** Solution lines and red herrings mixed; public ids are positions in the shuffled array. */
export function parsonsLines(exercise: ParsonsExercise, seed: number): PublicLine[] {
  const combined = [...exercise.solution, ...exercise.redHerrings];
  return shuffled(combined, seed).map((l, i) => ({ id: String(i), code: l.code, indent: l.indent }));
}

/** What the student may see: never correctIndex, accepted answers or the solution order. `id` is the public one. */
export function publicView(exercise: Exercise, seed: number, id: string): PublicExercise {
  switch (exercise.type) {
    case 'mc':
      return { id, type: 'mc', title: exercise.title, question: exercise.question, options: exercise.options };
    case 'text':
      return { id, type: 'text', title: exercise.title, prompt: exercise.prompt };
    case 'parsons':
      return {
        id,
        type: 'parsons',
        title: exercise.title,
        description: exercise.description,
        lines: parsonsLines(exercise, seed),
      };
    case 'open': {
      const view: PublicExercise = { id, type: 'open', title: exercise.title, prompt: exercise.prompt, input: exercise.input };
      if (exercise.placeholder !== undefined) view.placeholder = exercise.placeholder;
      return view;
    }
  }
}

/** Public ids of the solution lines, in solution order, for the parsons board. */
export function solutionOf(ex: Exercise, seed: number): ExerciseSolution | null {
  switch (ex.type) {
    case 'open':
      return null;
    case 'mc':
      return { type: 'mc', correctIndex: ex.correctIndex };
    case 'text':
      return ex.caseSensitive ? { type: 'text', accepted: ex.accepted, caseSensitive: true } : { type: 'text', accepted: ex.accepted };
    case 'parsons': {
      const lines = parsonsLines(ex, seed);
      const used = new Set<string>();
      const order = ex.solution.map((want) => {
        const hit = lines.find((l) => !used.has(l.id) && l.code === want.code && l.indent === want.indent)!;
        used.add(hit.id);
        return hit.id;
      });
      return { type: 'parsons', order };
    }
  }
}

export const isCorrect = (score: number): boolean => score >= 0.999;

/** Server-side grading, 0..1. mc/text are all-or-nothing; parsons scores exact-position slots. */
export function grade(exercise: Exercise, payload: AnswerPayload, seed: number): number {
  if (exercise.type !== payload.type) {
    throw new AppError(400, 'VALIDATION', 'The answer does not match the exercise type.');
  }
  switch (exercise.type) {
    case 'mc': {
      if (payload.type !== 'mc') break;
      if (payload.choice >= exercise.options.length) {
        throw new AppError(400, 'VALIDATION', 'choice: must point at one of the options.');
      }
      return payload.choice === exercise.correctIndex ? 1 : 0;
    }
    case 'text': {
      if (payload.type !== 'text') break;
      const norm = normaliseTextAnswer(payload.answer, exercise.caseSensitive);
      return exercise.accepted.some((a) => normaliseTextAnswer(a, exercise.caseSensitive) === norm) ? 1 : 0;
    }
    case 'parsons': {
      if (payload.type !== 'parsons') break;
      const lines = parsonsLines(exercise, seed);
      const seen = new Set<string>();
      const placed = payload.order.map((id) => {
        const n = Number(id);
        if (!Number.isInteger(n) || n < 0 || n >= lines.length || seen.has(id)) {
          throw new AppError(400, 'VALIDATION', 'order: unknown or repeated line id.');
        }
        seen.add(id);
        return lines[n]!;
      });
      // Same semantics as ParsonXam: a slot is right when code and indent match at that
      // position; identical lines are interchangeable, herrings simply fail their slot.
      let right = 0;
      for (const [i, want] of exercise.solution.entries()) {
        const got = placed[i];
        if (got && got.code === want.code && got.indent === want.indent) right++;
      }
      return right / exercise.solution.length;
    }
    case 'open': {
      if (payload.type !== 'open') break;
      const matches = exercise.input === 'text' ? payload.text !== undefined && payload.done === undefined : payload.done === true && payload.text === undefined;
      if (!matches) {
        throw new AppError(400, 'VALIDATION', `payload: this exercise expects ${exercise.input === 'text' ? 'a text' : 'done: true'}.`);
      }
      return 1; // never graded, but counts as answered
    }
  }
  throw new AppError(400, 'VALIDATION', 'The answer does not match the exercise type.');
}

export type Distribution =
  | { kind: 'mc'; options: { text: string; count: number; correct: boolean }[] }
  | { kind: 'text'; correctCount: number; wrongCount: number; groups: { answer: string; count: number; correct: boolean }[] }
  | { kind: 'parsons'; correctCount: number; averageScore: number }
  /** Texts only, in submission order: never names or participant ids (the projector shows this). */
  | { kind: 'open'; input: 'text' | 'none'; count: number; texts: string[] };

export interface GradedAnswer {
  payload: AnswerPayload;
  score: number;
}

/** Aggregate for the closed exercise — what the plenary sees. */
export function aggregate(exercise: Exercise, answers: GradedAnswer[]): Distribution {
  switch (exercise.type) {
    case 'mc': {
      const counts = exercise.options.map(() => 0);
      for (const a of answers) {
        if (a.payload.type === 'mc' && a.payload.choice < counts.length) counts[a.payload.choice]!++;
      }
      return {
        kind: 'mc',
        options: exercise.options.map((text, i) => ({ text, count: counts[i]!, correct: i === exercise.correctIndex })),
      };
    }
    case 'text': {
      // Grouped by the grading form (trimmed, single spaces, case-folded unless case-sensitive);
      // each group is displayed with its most frequent spelling (first seen wins ties).
      const groups = new Map<string, { count: number; correct: boolean; spellings: Map<string, number> }>();
      let correctCount = 0;
      for (const a of answers) {
        if (a.payload.type !== 'text') continue;
        const key = normaliseTextAnswer(a.payload.answer, exercise.caseSensitive);
        const g = groups.get(key) ?? { count: 0, correct: isCorrect(a.score), spellings: new Map() };
        g.count++;
        const spelling = a.payload.answer.trim().replace(/\s+/g, ' ');
        g.spellings.set(spelling, (g.spellings.get(spelling) ?? 0) + 1);
        groups.set(key, g);
        if (isCorrect(a.score)) correctCount++;
      }
      const display = (spellings: Map<string, number>): string => {
        let best = '';
        let bestCount = 0;
        for (const [s, n] of spellings) {
          if (n > bestCount) {
            best = s;
            bestCount = n;
          }
        }
        return best;
      };
      return {
        kind: 'text',
        correctCount,
        wrongCount: answers.length - correctCount,
        groups: [...groups.values()]
          .map((g) => ({ answer: display(g.spellings), count: g.count, correct: g.correct }))
          .sort((a, b) => b.count - a.count),
      };
    }
    case 'parsons': {
      const correctCount = answers.filter((a) => isCorrect(a.score)).length;
      const averageScore = answers.length
        ? Math.round((answers.reduce((sum, a) => sum + a.score, 0) / answers.length) * 100) / 100
        : 0;
      return { kind: 'parsons', correctCount, averageScore };
    }
    case 'open': {
      const open = answers.filter((a) => a.payload.type === 'open');
      const texts = exercise.input === 'text' ? open.flatMap((a) => (a.payload.type === 'open' && a.payload.text ? [a.payload.text] : [])) : [];
      return { kind: 'open', input: exercise.input, count: open.length, texts };
    }
  }
}
