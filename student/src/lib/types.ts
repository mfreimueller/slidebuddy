// API shapes of the student app. Mirrors backend/src/lib/api_types.ts (types only) — keep in sync.

export type SlideKind = 'slide' | 'exercise' | 'dashboard';
export type RunPhase = 'open' | 'closed' | 'revealed';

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

export type AnswerPayload =
	| { type: 'mc'; choice: number }
	| { type: 'text'; answer: string }
	| { type: 'parsons'; order: string[] }
	/** Never graded: `text` for input 'text', `done` for input 'none'. */
	| { type: 'open'; text?: string; done?: true };

export type LookupResponse =
	| { kind: 'live'; title: string }
	| { kind: 'review'; title: string; maxSlide: number }
	/** `courseId` is optional for older backends; the app then matches by name. */
	| { kind: 'course'; title: string; courseId?: string; /** The teacher opened sign-in by name; absent on older backends. */ nameSignin?: boolean };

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
	visible: number[];
	projectorSlide: number;
	running: { slide: number; phase: 'open' } | null;
	status: 'live';
}

export type ExerciseSolution =
	| { type: 'mc'; correctIndex: number }
	/** `caseSensitive` only when the exercise sets it. */
	| { type: 'text'; accepted: string[]; caseSensitive?: boolean }
	| { type: 'parsons'; order: string[] };

export interface OwnAnswer {
	payload: AnswerPayload;
	score?: number;
	correct?: boolean;
}

export interface StudentSlideResponse {
	index: number;
	kind: SlideKind;
	html: string;
	exercises?: PublicExercise[];
	run?: { phase: RunPhase } | null;
	mine?: Record<string, OwnAnswer>;
	solutions?: Record<string, ExerciseSolution>;
}

export interface SubmitAnswersResponse {
	submittedAt: string;
}

/** A review slide. `kind` is missing on older backends: that counts as 'slide'. Exercise slides carry their solutions (self-study). */
export interface ReviewSlide {
	index: number;
	kind?: 'slide' | 'exercise';
	html: string;
	exercises?: PublicExercise[];
	/** Keyed by public exercise id; `open` exercises have no entry. */
	solutions?: Record<string, ExerciseSolution>;
}

export interface ReviewResponse {
	title: string;
	maxSlide: number;
	css: string;
	slides: ReviewSlide[];
}

/** GET /public/decks/:publicId (anonymous). Exercises are read-only: no solutions, no way to answer. */
export interface PublicDeckResponse {
	title: string;
	css: string;
	slides: { index: number; kind: 'slide' | 'exercise'; html: string; exercises?: PublicExercise[] }[];
}
