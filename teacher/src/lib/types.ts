// API shapes (mirrors backend/src/lib/sets.ts and exercises.ts).

export type NameMode = 'named' | 'anonymous';

export interface SetSummary {
	id: number;
	title: string;
	nameMode: NameMode;
	exerciseCount: number;
	createdAt: string;
	updatedAt: string;
}

export interface ExerciseSet {
	id: number;
	title: string;
	nameMode: NameMode;
	exercises: Exercise[];
	createdAt: string;
	updatedAt: string;
}

interface ExerciseBase {
	id: string;
	title: string;
}

export interface McExercise extends ExerciseBase {
	type: 'mc';
	question: string;
	options: string[];
	correctIndex: number;
}

export interface TextExercise extends ExerciseBase {
	type: 'text';
	prompt: string;
	accepted: string[];
	caseSensitive: boolean;
}

export interface ParsonsLine {
	code: string;
	indent: number;
}

export interface ParsonsExercise extends ExerciseBase {
	type: 'parsons';
	description: string;
	solution: ParsonsLine[];
	redHerrings: ParsonsLine[];
}

export type Exercise = McExercise | TextExercise | ParsonsExercise;

export type SessionStatus = 'lobby' | 'running' | 'ended';

export interface SessionSummary {
	id: number;
	title: string;
	code: string;
	status: SessionStatus;
	nameMode: NameMode;
	participantCount: number;
	createdAt: string;
	endedAt: string | null;
}

export interface Session {
	id: number;
	setId: number;
	title: string;
	nameMode: NameMode;
	code: string;
	status: SessionStatus;
	joinLocked: boolean;
	exercises: Exercise[];
	createdAt: string;
	endedAt: string | null;
}

export interface ParticipantView {
	id: number;
	label: string;
	position: number;
	kicked: boolean;
	online: boolean;
	joinedAt: string;
	lastSeenAt: string;
}

/** "K7M2QX" -> "K7M-2QX" */
export function formatCode(code: string): string {
	return `${code.slice(0, 3)}-${code.slice(3)}`;
}

export interface ExerciseState {
	id: string;
	type: Exercise['type'];
	title: string;
	state: 'pending' | 'active' | 'closed';
	answeredCount: number;
}

export type AnswerPayload =
	| { type: 'mc'; choice: number }
	| { type: 'text'; answer: string }
	| { type: 'parsons'; order: string[] };

export type Distribution =
	| { kind: 'mc'; options: { text: string; count: number; correct: boolean }[] }
	| { kind: 'text'; correctCount: number; wrongCount: number; groups: { answer: string; count: number; correct: boolean }[] }
	| { kind: 'parsons'; correctCount: number; averageScore: number };

export interface CurrentExercise {
	exerciseId: string;
	type: Exercise['type'];
	title: string;
	phase: 'active' | 'closed';
	answeredCount: number;
	distribution: Distribution | null;
	perStudent: { participantId: number; label: string; payload: AnswerPayload; score: number; submittedAt: string }[];
}

export interface Dashboard {
	session: Session;
	participants: ParticipantView[];
	exercises: ExerciseState[];
	current: CurrentExercise | null;
}

export const TYPE_LABEL: Record<Exercise['type'], string> = {
	mc: 'Multiple choice',
	text: 'Text answer',
	parsons: 'Parsons puzzle'
};

/** One line of meta text under an exercise title in the set view. */
export function exerciseMeta(e: Exercise): string {
	switch (e.type) {
		case 'mc':
			return `${e.options.length} options`;
		case 'text':
			return `${e.accepted.length} accepted answer${e.accepted.length === 1 ? '' : 's'}`;
		case 'parsons':
			return `${e.solution.length} lines, ${e.redHerrings.length} red herrings`;
	}
}
