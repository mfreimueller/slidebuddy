// Response shapes of the presentation API. Types only, so the frontends can mirror them.
// Student-facing types must never carry solutions before the teacher reveals them.
import type { PublicExercise, AnswerPayload } from './grading.js';
import type { Exercise } from './exercises.js';
import type { SlideKind } from './decks/parse.js';
import type { ParticipantView } from './participants.js';
import type { RunPhase } from './answers.js';
import type { DeckAccess } from './deck_access.js';
import type { DeckAssetInfo, DeckSourceInfo, DeckSummary, DeckVersionInfo, DeckVia, SaveSourceResult } from './decks/store.js';
import type { SlideError, SlidePreview } from './decks/preview.js';

export type { DeckAssetInfo, DeckSourceInfo, DeckSummary, DeckVersionInfo, DeckVia, SaveSourceResult, SlideError };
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
  /** Course the presentation belongs to; null = ad-hoc. */
  course: { id: string; name: string } | null;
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
  | { kind: 'parsons'; correctCount: number; averageScore: number }
  /** Texts only, in submission order; never names. `texts` is empty for input 'none'. */
  | { kind: 'open'; input: 'text' | 'none'; count: number; texts: string[] };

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
  /** Course the presentation belongs to; null = ad-hoc. The projector shows how its students join. */
  course: { id: string; name: string } | null;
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
  /** Ad-hoc presentations: joining by code is locked. Always false for course presentations. */
  joinLocked: boolean;
  runs: TeacherRunState[];
}

/**
 * GET /api/teacher/presentations/:id/open-answers[?slide=n]: the answers to `open` exercises with
 * names (teacher only; never shown on the projector). Answers are newest first; exercises in deck order.
 */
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

export type LookupResponse =
  | { kind: 'live'; title: string }
  | { kind: 'review'; title: string; maxSlide: number }
  | { kind: 'course'; title: string; courseId: string; /** The teacher has opened sign-in by name. */ nameSignin: boolean };

/** POST /api/student/courses/:id/live/join: like JoinResponse plus the code for the /p/:code/* live API. */
export interface CourseJoinResponse extends JoinResponse {
  code: string;
}

export interface StudentMeCourse {
  id: string;
  name: string;
  schoolYearId: string;
  archived: boolean;
  live: boolean;
  /** Decks with unlockedTo >= 1. */
  deckCount: number;
}

export interface StudentMeResponse {
  email: string;
  name: string;
  courses: StudentMeCourse[];
}

export interface StudentCourseResponse {
  id: string;
  name: string;
  subject: string;
  schoolYearId: string;
  archived: boolean;
  live: { slug: string; title: string } | null;
  decks: {
    slug: string;
    title: string;
    unlockedTo: number;
    slideCount: number;
    /** Slides the student can open now (exercises and dashboards do not count). */
    openSlides: number;
    /** Slides the student could open with everything unlocked. */
    totalOpenSlides: number;
  }[];
}

/** POST /api/student/name-signin/list. `id` is opaque (never the email). */
export interface NameSigninListResponse {
  courseName: string;
  /** End of the window (ISO). */
  until: string;
  students: { id: string; name: string }[];
}

/** POST /api/student/name-signin, 202 with the course's approval on. The token is the only way to poll the request. */
export interface NameSigninPendingResponse {
  requestToken: string;
  /** Two digits the student tells the teacher when asked. */
  confirmCode: string;
  name: string;
}

/** POST /api/student/name-signin, 200 with approval off: signed in at once, earlier sessions are gone. */
export interface NameSigninImmediateResponse {
  name: string;
  session: StudentSessionResponse;
}

export type NameSigninRequestResponse = NameSigninPendingResponse | NameSigninImmediateResponse;

/** POST /api/student/name-signin/status. `approved` comes once, with the session. */
export type NameSigninStatusResponse =
  | { status: 'pending' | 'declined' | 'expired' }
  | { status: 'approved'; session: StudentSessionResponse };

/** GET /api/courses/:id/name-signin/requests: open requests, oldest first. `until` is null while the window is closed. */
export interface NameSigninRequestsResponse {
  until: string | null;
  requests: { id: number; name: string; email: string; confirmCode: string; createdAt: string }[];
}

export interface StudentLoginResponse {
  requestId: string;
}

export interface StudentSessionResponse {
  sessionToken: string;
  email: string;
  name: string;
  /** Null after an email-only sign-in (no course code). */
  courseId: string | null;
}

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
  /** `caseSensitive` only when the exercise sets it. */
  | { type: 'text'; accepted: string[]; caseSensitive?: boolean }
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
  /** The student's own answers by exercise id; score/correct only when revealed, never for `open` exercises. */
  mine?: Record<string, { payload: AnswerPayload; score?: number; correct?: boolean }>;
  /** Only when the run is revealed; `open` exercises have none. */
  solutions?: Record<string, ExerciseSolution>;
}

export interface SubmitAnswersResponse {
  submittedAt: string;
}

/** Review (self-study): exercise slides carry their exercises and solutions; the client checks answers itself. */
export type ReviewSlide =
  | { index: number; kind: 'slide'; html: string }
  | {
      index: number;
      kind: 'exercise';
      html: string;
      exercises: PublicExercise[];
      /** Keyed by public exercise id; `open` exercises have no entry. */
      solutions: Record<string, ExerciseSolution>;
    };

export interface ReviewResponse {
  title: string;
  maxSlide: number;
  css: string;
  slides: ReviewSlide[];
}

/**
 * GET /api/public/decks/:publicId (anonymous): the deck's last good version without dashboards. Slide indices are the
 * deck's own (dashboard slides leave gaps). Exercise slides are read-only: `exercises` as students see them in live mode
 * (never solutions or internal ids; the ids are keyed with the deck's public secret).
 */
export interface PublicDeckResponse {
  title: string;
  css: string;
  slides: { index: number; kind: 'slide' | 'exercise'; html: string; exercises?: PublicExercise[] }[];
}

// Courses (teacher)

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
  /** Id of the running course presentation, if any. */
  livePresentationId: number | null;
  deckCount: number;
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
  /** Optional last name (sorting); null when there is none. */
  lastName: string | null;
  /** `roster`: from the roster file (revoke only); `added`: added on the Students tab (can be removed, renamed). */
  source: 'roster' | 'added';
  blocked: boolean;
  /** Has a non-expired student session. */
  signedIn: boolean;
  lastSeenAt: string | null;
  /** Number of the course's presentations the student joined. */
  attended: number;
  /** How the newest valid session was created; null when not signed in. */
  signInMethod: 'email' | 'name' | null;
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

/** Body of `POST /courses/:id/students` (1 to 200 entries). */
export interface AddCourseStudentsRequest {
  students: { email: string; name: string; lastName?: string }[];
}

export interface AddCourseStudentsResponse {
  added: CourseStudentState[];
  /** Normalised emails that already belonged to the course. */
  skipped: string[];
}

/** Body of `PATCH /courses/:id/students/:email`; `lastName: null` clears it. */
export interface UpdateCourseStudentRequest {
  name: string;
  lastName?: string | null;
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
  teachers: string[];
  students: CourseStudentState[];
  /** Id of the running course presentation, if any. */
  livePresentationId: number | null;
  /** End of the open sign-in-by-name window (ISO), null when closed or past. */
  nameSigninUntil: string | null;
  /** Must the teacher approve each sign-in by name? Off by default. */
  nameSigninApproval: boolean;
  /** Do students see the slide the teacher is on in the live view? Off by default. */
  liveShowCurrent: boolean;
  /** Archived year whose decks could not be pinned to a commit: they may change under the course. */
  pinWarning: boolean;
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

// ---- Deck editing (teacher, docs/spec-deck-editor.md §4) ----

/** GET /api/teacher/decks/:slug/source */
export type DeckSourceResponse = DeckSourceInfo & { access: DeckAccess };
/** PUT /api/teacher/decks/:slug/public body (owner). */
export interface SetDeckPublicRequest {
  public: boolean;
}
/** Response of PUT /api/teacher/decks/:slug/public and POST .../public/rotate; `url` is null while the deck is private. */
export interface DeckPublicResponse {
  public: boolean;
  url: string | null;
}
/** POST /api/teacher/decks/folder-actions body: acts on every deck in `folder` and below (teacher session only). */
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
/** PUT /api/teacher/decks/:slug/source body. */
export interface SaveDeckSourceRequest {
  markdown: string;
  /** The revision the edit is based on. */
  revision: number;
}
/** PUT /api/teacher/decks/:slug/source: the stored revision; `error` when the markdown does not render (it is stored anyway). */
export type SaveDeckSourceResponse = SaveSourceResult;
/** 409 REVISION_CONFLICT body (on top of ApiError). */
export interface RevisionConflictBody extends ApiError {
  revision: number;
  updatedBy: string | null;
  updatedAt: string;
  updatedVia: DeckVia;
}
/** 422 DECK_INVALID body of an agent's PUT source: the markdown does not render, nothing was stored. */
export interface DeckInvalidBody extends ApiError {
  problem: { message: string; slide: number | null };
}
/** GET /api/teacher/decks/:slug/versions: newest first. */
export type DeckVersionsResponse = DeckVersionInfo[];
/** GET /api/teacher/decks/:slug/versions/:id */
export type DeckVersionResponse = DeckVersionInfo & { markdown: string };
/** POST /api/teacher/decks/:slug/versions/:id/restore body. */
export interface RestoreDeckVersionRequest {
  /** The deck's current revision. */
  revision: number;
}
/** POST /api/teacher/decks/:slug/versions/:id/restore: like a save (a new revision). */
export type RestoreDeckVersionResponse = SaveSourceResult;
/** POST /api/teacher/decks body. */
export interface CreateDeckRequest {
  title: string;
  folder?: string;
}
/** PATCH /api/teacher/decks/:slug body. */
export interface UpdateDeckRequest {
  title?: string;
  folder?: string;
}
/** POST /api/teacher/decks/:slug/render body; `slide` is the 1-based authoring slide (dashboards not counted). */
export interface RenderSlideRequest {
  markdown: string;
  slide: number;
}
/** Exercises are complete (solutions included): teacher side only. */
export type RenderSlideResponse = SlidePreview;
/** POST /api/teacher/decks/:slug/assets (multipart `file`, optional `path`). */
export type UploadDeckAssetResponse = DeckAssetInfo;
