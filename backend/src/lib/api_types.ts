// Response shapes of the presentation API. Types only, so the frontends can mirror them.
// Student-facing types must never carry solutions before the teacher reveals them.
import type { PublicExercise, AnswerPayload } from './grading.js';
import type { Exercise } from './exercises.js';
import type { SlideKind } from './decks/parse.js';
import type { ParticipantView } from './participants.js';
import type { RunPhase } from './answers.js';

export type { SlideKind, PublicExercise, AnswerPayload, Exercise, ParticipantView, RunPhase };

/** Error body of every failing request (AppError); some errors add extra fields. */
export interface ApiError {
  error: string;
  message: string;
}

// ---- Teacher ----

export interface CreatePresentationResponse {
  id: number;
  liveCode: string;
}

/** GET /api/teacher/presentations: the teacher's running presentations, newest first. */
export interface PresentationListItem {
  id: number;
  deckSlug: string;
  title: string;
  liveCode: string;
  startedAt: string;
}

/** GET /api/teacher/presentations/:id/deck. Includes solutions: the teacher may see them. */
export interface TeacherDeckResponse {
  slug: string;
  title: string;
  version: string;
  css: string;
  slides: { index: number; kind: SlideKind; html: string; exercises: Exercise[] }[];
}

/** Aggregates as the teacher sees them; `correct` flags only exist once the run is revealed. */
export type TeacherDistribution =
  | { kind: 'mc'; options: { text: string; count: number; correct?: boolean }[] }
  | { kind: 'text'; correctCount: number; wrongCount: number; groups: { answer: string; count: number; correct?: boolean }[] }
  | { kind: 'parsons'; correctCount: number; averageScore: number };

export interface TeacherRunState {
  slide: number;
  phase: RunPhase;
  /** Distinct participants who answered anything on this slide. */
  answeredBy: number;
  exercises: {
    id: string;
    answered: number;
    /** Only for closed and revealed runs. */
    distribution?: TeacherDistribution;
  }[];
}

/** GET /api/teacher/presentations/:id (also the body of goto and exercise start/close/reveal). */
export interface TeacherPresentationState {
  id: number;
  deckSlug: string;
  title: string;
  liveCode: string;
  /** ISO timestamp the presentation started. */
  startedAt: string;
  currentSlide: number;
  maxReached: number;
  rev: number;
  deckVersion: string;
  slideCount: number;
  /** Slides a student may fetch right now. */
  studentVisible: number[];
  participants: ParticipantView[];
  runs: TeacherRunState[];
}

/** GET /api/teacher/decks/:slug/print: every printable slide (no exercise or dashboard slides). */
export interface DeckPrintResponse {
  title: string;
  css: string;
  slides: { index: number; html: string }[];
}

export interface EndPresentationResponse {
  reviewCode: { code: string; maxSlide: number } | null;
}

export interface ReviewCodeListItem {
  id: number;
  deckSlug: string;
  deckTitle: string;
  code: string;
  maxSlide: number;
  label: string | null;
  createdAt: string;
  revokedAt: string | null;
}

// ---- Student ----

export type LookupResponse = { kind: 'live'; title: string } | { kind: 'review'; title: string; maxSlide: number };

export interface JoinResponse {
  token: string;
  name: string;
  initials: string;
}

export interface StudentState {
  rev: number;
  deckVersion: string;
  title: string;
  slideCount: number;
  kinds: SlideKind[];
  /** Slides the student may fetch. */
  visible: number[];
  /** The slide on the projector (the teacher's current slide). */
  projectorSlide: number;
  /** The open exercise run; students are pulled onto this slide. */
  running: { slide: number; phase: 'open' } | null;
  status: 'live';
}

/** The correct answer of one exercise, only sent once the run is revealed. */
export type ExerciseSolution =
  | { type: 'mc'; correctIndex: number }
  | { type: 'text'; accepted: string[] }
  /** `order` holds the public line ids in solution order. */
  | { type: 'parsons'; order: string[] };

export interface StudentSlideResponse {
  index: number;
  kind: SlideKind;
  html: string;
  /** Exercise slides only. */
  exercises?: PublicExercise[];
  /** Exercise slides only: null when the slide was never started. */
  run?: { phase: RunPhase } | null;
  /** The student's own answers by exercise id; score/correct only when revealed. */
  mine?: Record<string, { payload: AnswerPayload; score?: number; correct?: boolean }>;
  /** Only when the run is revealed. */
  solutions?: Record<string, ExerciseSolution>;
}

export interface SubmitAnswersResponse {
  submittedAt: string;
}

export interface ReviewResponse {
  title: string;
  maxSlide: number;
  css: string;
  slides: { index: number; html: string }[];
}
