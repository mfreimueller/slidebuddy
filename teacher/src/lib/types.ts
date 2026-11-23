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
