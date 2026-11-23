// API shapes for the student app (mirrors backend publicView + state response).

export interface PublicLine {
	id: string;
	code: string;
	indent: number;
}

export type PublicExercise = (
	| { id: string; type: 'mc'; title: string; question: string; options: string[] }
	| { id: string; type: 'text'; title: string; prompt: string }
	| { id: string; type: 'parsons'; title: string; description: string; lines: PublicLine[] }
) & { phase: 'active' | 'closed' };

export interface OwnAnswer {
	submittedAt: string;
	score?: number;
	correct?: boolean;
}

export interface RoomState {
	session: { title: string; status: 'lobby' | 'running' | 'ended'; nameMode: string; joinLocked: boolean };
	participant: { label: string };
	exercise: PublicExercise | null;
	answer: OwnAnswer | null;
}

export type AnswerPayload =
	| { type: 'mc'; choice: number }
	| { type: 'text'; answer: string }
	| { type: 'parsons'; order: string[] };
