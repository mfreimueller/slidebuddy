import { MIGRATION_0001_TEACHERS_AND_AUTH } from './0001_teachers_and_auth.js';
import { MIGRATION_0002_EXERCISE_SETS } from './0002_exercise_sets.js';
import { MIGRATION_0003_SESSIONS_AND_PARTICIPANTS } from './0003_sessions_and_participants.js';
import { MIGRATION_0004_ANSWERS_AND_RUNS } from './0004_answers_and_runs.js';
import { MIGRATION_0005_PRESENTATIONS } from './0005_presentations.js';
import { MIGRATION_0006_COURSES } from './0006_courses.js';
import { MIGRATION_0007_NAME_SIGNIN } from './0007_name_signin.js';
import { MIGRATION_0008_DECKS } from './0008_decks.js';
import { MIGRATION_0009_DECK_GOOD_VERSION } from './0009_deck_good_version.js';
import { MIGRATION_0010_ONE_EXERCISE_PER_SLIDE } from './0010_one_exercise_per_slide.js';
import { MIGRATION_0011_DECK_VERSIONS_AND_AGENT_TOKENS } from './0011_deck_versions_and_agent_tokens.js';
import { MIGRATION_0012_PRESENTATION_SECRET } from './0012_presentation_secret.js';
import { MIGRATION_0013_NAME_SIGNIN_REQUESTS } from './0013_name_signin_requests.js';
import { MIGRATION_0014_JOIN_LOCK } from './0014_join_lock.js';
import { MIGRATION_0015_NAME_SIGNIN_APPROVAL } from './0015_name_signin_approval.js';
import { MIGRATION_0016_TEACHER_IDENTITIES } from './0016_teacher_identities.js';
import { MIGRATION_0017_OWNERSHIP } from './0017_ownership.js';
import { MIGRATION_0018_PUBLIC_DECKS } from './0018_public_decks.js';
import { MIGRATION_0019_COURSE_STUDENTS } from './0019_course_students.js';
import { MIGRATION_0020_LIVE_SHOW_CURRENT } from './0020_live_show_current.js';
import { MIGRATION_0021_EMAIL_ONLY_SIGNIN } from './0021_email_only_signin.js';
import type { SQLInstance } from '../sql.js';

export interface Migration {
  version: number;
  name: string;
  statements: string[];
  /**
   * Optional code step, run after the statements and before the version is recorded. A crash in between
   * repeats the whole migration, so it must be safe to run again.
   */
  run?: (db: SQLInstance) => Promise<void>;
}

export const MIGRATIONS: Migration[] = [
  MIGRATION_0001_TEACHERS_AND_AUTH,
  MIGRATION_0002_EXERCISE_SETS,
  MIGRATION_0003_SESSIONS_AND_PARTICIPANTS,
  MIGRATION_0004_ANSWERS_AND_RUNS,
  MIGRATION_0005_PRESENTATIONS,
  MIGRATION_0006_COURSES,
  MIGRATION_0007_NAME_SIGNIN,
  MIGRATION_0008_DECKS,
  MIGRATION_0009_DECK_GOOD_VERSION,
  MIGRATION_0010_ONE_EXERCISE_PER_SLIDE,
  MIGRATION_0011_DECK_VERSIONS_AND_AGENT_TOKENS,
  MIGRATION_0012_PRESENTATION_SECRET,
  MIGRATION_0013_NAME_SIGNIN_REQUESTS,
  MIGRATION_0014_JOIN_LOCK,
  MIGRATION_0015_NAME_SIGNIN_APPROVAL,
  MIGRATION_0016_TEACHER_IDENTITIES,
  MIGRATION_0017_OWNERSHIP,
  MIGRATION_0018_PUBLIC_DECKS,
  MIGRATION_0019_COURSE_STUDENTS,
  MIGRATION_0020_LIVE_SHOW_CURRENT,
  MIGRATION_0021_EMAIL_ONLY_SIGNIN,
];
