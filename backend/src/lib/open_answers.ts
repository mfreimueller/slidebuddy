import type { SQLInstance } from '../db/sql.js';
import { answersForExercise, runsForPresentation } from './answers.js';
import type { OpenAnswersResponse } from './api_types.js';
import type { RenderedDeck } from './decks/parse.js';
import { listParticipants } from './participants.js';

// Teacher-side view of the answers to `open` exercises, with names. Never feed this to the
// projector: the distribution the projector gets (aggregate kind 'open') carries no names.

/**
 * The open exercises of a presentation in deck order (or of one slide), with every answer
 * (newest first) and the participants who have not answered yet. Slides whose exercise slide was
 * never started have no run and are left out.
 */
export async function openAnswers(
  db: SQLInstance,
  presentationId: number,
  deck: RenderedDeck,
  slide?: number
): Promise<OpenAnswersResponse> {
  const runs = new Map((await runsForPresentation(db, presentationId)).map((r) => [r.slide, r]));
  const participants = (await listParticipants(db, presentationId)).filter((p) => !p.kicked);
  const exercises: OpenAnswersResponse['exercises'] = [];
  for (const s of deck.slides) {
    if (slide !== undefined && s.index !== slide) continue;
    const run = runs.get(s.index);
    if (!run) continue;
    for (const ex of s.exercises) {
      if (ex.type !== 'open') continue;
      const rows = await answersForExercise(db, run.id, ex.id);
      const answered = new Set(rows.map((r) => r.participantId));
      exercises.push({
        slide: s.index,
        exerciseId: ex.id,
        title: ex.title,
        prompt: ex.prompt,
        input: ex.input,
        answers: rows
          .slice()
          .reverse()
          .map((r) => ({
            name: r.name,
            ...(r.payload.type === 'open' && r.payload.text !== undefined ? { text: r.payload.text } : {}),
            ...(r.payload.type === 'open' && r.payload.done ? { done: true as const } : {}),
            submittedAt: new Date(r.submittedAt).toISOString(),
          })),
        missing: participants.filter((p) => !answered.has(p.id)).map((p) => p.name),
      });
    }
  }
  return { exercises };
}

const BOM = '\uFEFF';

// Semicolon-separated (German-locale Excel), so ';' forces quoting too. A leading = + - @ would be
// evaluated as a formula when a teacher opens the file in Excel, so such cells get a leading apostrophe.
function cell(v: string): string {
  const safe = /^[=+\-@\t\r]/.test(v) ? `'${v}` : v;
  return /[";\r\n]/.test(safe) ? `"${safe.replace(/"/g, '""')}"` : safe;
}

/** Excel-friendly CSV (UTF-8 BOM, CRLF): one row per answer, exercises in deck order, oldest answer first. */
export function openAnswersCsv(data: OpenAnswersResponse): string {
  const lines = ['name;exercise;answer;submittedAt'];
  for (const ex of data.exercises) {
    for (const a of ex.answers.slice().reverse()) {
      lines.push([a.name, ex.title, a.text ?? (a.done ? 'done' : ''), a.submittedAt].map(cell).join(';'));
    }
  }
  return BOM + lines.join('\r\n') + '\r\n';
}
