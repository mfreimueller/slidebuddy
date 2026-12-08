// Mirrors backend/src/lib/api_types.ts (teacher-facing part). Keep in sync by hand.

export type SlideKind = 'slide' | 'exercise' | 'dashboard';
export type RunPhase = 'open' | 'closed' | 'revealed';

export type Exercise =
	| { id: string; type: 'mc'; title: string; question: string; options: string[]; correctIndex: number }
	| { id: string; type: 'text'; title: string; prompt: string; accepted: string[]; caseSensitive: boolean }
	| {
			id: string;
			type: 'parsons';
			title: string;
			description: string;
			solution: { code: string; indent: number }[];
			redHerrings: { code: string; indent: number }[];
	  }
	/** Never graded: students write free text (`input: 'text'`) or only tap Done (`'none'`). */
	| { id: string; type: 'open'; title: string; prompt: string; input: 'text' | 'none'; placeholder?: string };

/** Who wrote the current content of a deck: the teacher app (or an import), or a teacher's agent. */
export type DeckVia = 'teacher' | 'agent';

export interface DeckSummary {
	slug: string;
	/** Display folder of the deck, e.g. POS/3xHIF (parent path of the deck folder) (same as `folder`). */
	path: string;
	folder: string;
	title: string;
	slideCount: number;
	exerciseSlideCount: number;
	version: string;
	/** Changes with every save. */
	revision: number;
	/** Set when the last save does not render; the other fields then describe the last good state. */
	error?: string;
	updatedAt: string;
	/** Display name of the teacher who saved last; null for an import. */
	updatedBy: string | null;
	updatedVia: DeckVia;
	source: 'import' | 'app';
	/** Courses of non-archived school years that have the deck assigned. */
	courses: number;
	/** Display name of the owner; null for a deck without one. */
	owner: string | null;
	/** What the signed-in teacher may do: `use` reads, presents and duplicates; `edit` also changes; `owner` also deletes and manages members. */
	access: 'owner' | 'edit' | 'use';
	/** Reachable by link without signing in. */
	public: boolean;
	/** The link while the deck is public. */
	publicUrl: string | null;
}

/** Response of PUT /teacher/decks/:slug/public and POST .../public/rotate. */
export interface DeckPublicResponse {
	public: boolean;
	url: string | null;
}

export interface DeckAssetInfo {
	path: string;
	contentType: string;
	size: number;
}

export interface DeckParseError {
	message: string;
	/** 1-based authoring slide; null for a problem with the deck as a whole. */
	slide: number | null;
}

/** GET /teacher/decks/:slug/source */
export interface DeckSourceResponse {
	slug: string;
	folder: string;
	title: string;
	markdown: string;
	revision: number;
	assets: DeckAssetInfo[];
	updatedAt: string;
	updatedBy: string | null;
	updatedVia: DeckVia;
	/** What the signed-in teacher may do with the deck. */
	access: DeckSummary['access'];
	public: boolean;
	publicUrl: string | null;
	error?: DeckParseError;
}

/** PUT /teacher/decks/:slug/source */
export interface SaveDeckSourceResponse {
	revision: number;
	title: string;
	slideCount: number;
	exerciseSlideCount: number;
	error?: DeckParseError;
}

/** 409 REVISION_CONFLICT body (on top of the usual error fields). */
export interface RevisionConflictData {
	revision: number;
	updatedBy: string | null;
	updatedAt: string;
	updatedVia: DeckVia;
}

/** GET /teacher/decks/:slug/versions: newest first. */
export interface DeckVersionInfo {
	id: number;
	revision: number;
	title: string;
	slideCount: number;
	savedAt: string;
	/** Display name of the teacher who wrote this content; null for an import. */
	savedBy: string | null;
	savedVia: DeckVia;
}

/** GET /teacher/decks/:slug/versions/:id */
export type DeckVersion = DeckVersionInfo & { markdown: string };

/** POST /teacher/decks/:slug/render */
export interface RenderSlideResponse {
	html: string;
	css: string;
	kind: SlideKind;
	exercises: Exercise[];
	errors: { slide: number | null; message: string }[];
}

export interface DeckPrintResponse {
	title: string;
	css: string;
	slides: { index: number; html: string }[];
}

export interface DeckListing {
	decks: DeckSummary[];
	/** When the listing was read. */
	syncedAt: string;
}

export interface PresentationListItem {
	id: number;
	deckSlug: string;
	title: string;
	liveCode: string;
	startedAt: string;
	/** Course the presentation belongs to; null = ad-hoc. */
	course: { id: string; name: string } | null;
}

export interface CreatePresentationResponse {
	id: number;
	liveCode: string;
}

export interface TeacherDeckResponse {
	slug: string;
	title: string;
	version: string;
	css: string;
	slides: { index: number; kind: SlideKind; html: string; exercises: Exercise[] }[];
}

export type TeacherDistribution =
	| { kind: 'mc'; options: { text: string; count: number; correct?: boolean }[] }
	| {
			kind: 'text';
			correctCount: number;
			wrongCount: number;
			groups: { answer: string; count: number; correct?: boolean }[];
	  }
	| { kind: 'parsons'; correctCount: number; averageScore: number }
	/** Texts only, in submission order; never names. `texts` is empty for input 'none'. */
	| { kind: 'open'; input: 'text' | 'none'; count: number; texts: string[] };

export interface TeacherRunState {
	slide: number;
	phase: RunPhase;
	answeredBy: number;
	exercises: { id: string; answered: number; distribution?: TeacherDistribution }[];
}

/** GET /api/teacher/presentations/:id/open-answers[?slide=n]: answers with names (teacher only), newest first. */
export interface OpenAnswersResponse {
	exercises: {
		slide: number;
		exerciseId: string;
		title: string;
		prompt: string;
		input: 'text' | 'none';
		answers: { name: string; text?: string; done?: true; submittedAt: string }[];
		/** Names of the (not kicked) participants without an answer. */
		missing: string[];
	}[];
}

export interface ParticipantView {
	id: number;
	name: string;
	initials: string;
	kicked: boolean;
	online: boolean;
	lastSeenAt: string;
}

export interface TeacherPresentationState {
	id: number;
	deckSlug: string;
	title: string;
	liveCode: string;
	/** Course the presentation belongs to; null = ad-hoc. The projector shows how its students join. */
	course: { id: string; name: string } | null;
	/** ISO timestamp the presentation started. */
	startedAt: string;
	currentSlide: number;
	maxReached: number;
	rev: number;
	deckVersion: string;
	slideCount: number;
	studentVisible: number[];
	participants: ParticipantView[];
	/** Ad-hoc presentations: joining by code is locked. Always false for course presentations. */
	joinLocked: boolean;
	runs: TeacherRunState[];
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

// Courses (teacher). `livePresentationId` and the revoke/restore/presentation routes are part of T9.

export interface CourseYearInfo {
	id: string;
	startsOn: string;
	endsOn: string;
	archived: boolean;
}

export interface CourseListItem {
	id: string;
	name: string;
	subject: string;
	className: string;
	schoolYearId: string;
	studentCount: number;
	deckCount: number;
	/** The running presentation of this course, if any. */
	livePresentationId: number | null;
}

export interface CourseListResponse {
	/** false = no roster configured (ROSTER_DIR unset). */
	enabled: boolean;
	years: CourseYearInfo[];
	courses: CourseListItem[];
	errors: { file: string; message: string }[];
	loadedAt: string | null;
}

export interface CourseStudentState {
	email: string;
	name: string;
	blocked: boolean;
	/** Has a non-expired student session. */
	signedIn: boolean;
	lastSeenAt: string | null;
	/** Number of the course's presentations the student joined. */
	attended: number;
	/** How the newest valid session was created; null when not signed in. */
	signInMethod: 'email' | 'name' | null;
	/** `added`: added on the Students tab (can be removed); `roster`: from the master data. */
	source: 'roster' | 'added';
	/** Optional last name; null if none. */
	lastName: string | null;
}

export interface ParticipationLesson {
	presentationId: number;
	startedAt: string;
	endedAt: string | null;
	deckSlug: string;
	/** The slug itself when the deck is no longer in the repo. */
	title: string;
	runsOpened: number;
	/** Answers to open exercises in this lesson. */
	openAnswers: number;
}

export interface ParticipationStudent {
	email: string;
	name: string;
	blocked: boolean;
	attended: number;
	/** Aligned with `lessons`. `answered` = runs of that lesson with at least one answer. */
	cells: { present: boolean; answered: number }[];
}

export interface ParticipationResponse {
	/** Newest first, running and ended. */
	lessons: ParticipationLesson[];
	students: ParticipationStudent[];
}

export interface DeleteYearResponse {
	yearId: string;
	deletedCourses: number;
	rosterFiles: string[];
}

export interface CourseDetailResponse {
	/** Number of presentations held in the course (for "attended n of m"). */
	lessonCount: number;
	id: string;
	name: string;
	subject: string;
	className: string;
	schoolYear: CourseYearInfo;
	code: string;
	/** End of the open sign-in-by-name window (ISO), null when closed or past. */
	nameSigninUntil: string | null;
	/** Must the teacher approve each sign-in by name? Off by default. */
	nameSigninApproval: boolean;
	/** Do students see the slide the teacher is on in the live view? Off by default. */
	liveShowCurrent: boolean;
	teachers: string[];
	students: CourseStudentState[];
	livePresentationId: number | null;
}

export interface CourseCodeResponse {
	code: string;
}

export interface CourseDeckItem {
	slug: string;
	/** The slug itself when the deck is no longer in the repo. */
	title: string;
	slideCount: number;
	exerciseSlideCount: number;
	/** Slides as the presentation numbers them, with a dashboard after every exercise slide: the scale of `unlockedTo`. */
	totalSlides: number;
	unlockedTo: number;
	position: number;
	/** The deck no longer exists in the deck repo. */
	missing: boolean;
	/** The deck's current files do not parse; the counts describe the last good version. */
	error?: string;
}

export interface CourseDecksResponse {
	decks: CourseDeckItem[];
}

export interface CopyCourseDecksResponse {
	results: { courseId: string; added: string[]; skipped: string[] }[];
}

export interface NameSigninResponse {
	until: string;
}

export interface NameSigninRequest {
	id: number;
	name: string;
	email: string;
	/** Two digits the student sees on their screen. */
	confirmCode: string;
	createdAt: string;
}

export interface NameSigninRequestsResponse {
	until: string | null;
	requests: NameSigninRequest[];
}

/** GET /teacher/decks/:slug/members */
export interface DeckMember {
	teacherId: number;
	email: string;
	name: string;
	role: 'owner' | 'editor';
}

/** GET /courses/:id/teachers */
export interface CourseTeacher {
	email: string;
	name: string | null;
	/** `roster` teachers come from the master data and cannot be removed here. */
	source: 'roster' | 'invited';
}

/** POST /api/teacher/decks/folder-actions body: acts on every deck in `folder` and below. */
export interface FolderActionRequest {
	folder: string;
	action: 'public' | 'private' | 'delete' | 'move';
	/** Required for `move`; may be '' (top level). */
	to?: string;
}
/** Response: `reason` is the error code the single-deck route would answer. */
export interface FolderActionResponse {
	changed: string[];
	skipped: { slug: string; reason: string }[];
}
