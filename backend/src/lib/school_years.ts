import { sql, type SQLInstance } from '../db/sql.js';
import { AppError } from '../errors.js';
import { isArchived } from './courses.js';
import { getDeckStore } from './decks/store.js';
import { withAddedStudentsMany } from './course_students.js';
import { teachesCourse } from './course_teachers.js';
import { getRoster, markYearDeleted, normalizeEmail, type Course } from './roster/index.js';

// Year state the roster cannot hold (table school_years): archiving pins decks, deleting wipes course data.

/**
 * Archives every roster year whose end date has passed and that is not archived yet: records
 * `archived_at` and pins each deck of the year's courses to a snapshot of the deck's current version
 * (spec §8). A deck that is gone or does not render cannot be pinned; its `pinned_snapshot_id` stays
 * NULL and a warning is logged.
 * Returns the ids of the years archived by this call.
 */
export async function ensureArchived(db: SQLInstance, now: Date = new Date()): Promise<string[]> {
  const roster = getRoster();
  if (!roster) return [];
  const { years, courses } = roster.listing();
  const due = years.filter((y) => isArchived(y, now));
  if (due.length === 0) return [];

  const done = new Set(
    (await db<{ id: string }[]>`SELECT id FROM school_years WHERE archived_at IS NOT NULL`).map((r) => r.id)
  );
  const archived: string[] = [];
  for (const year of due) {
    if (done.has(year.id)) continue;
    const courseIds = courses.filter((c) => c.schoolYearId === year.id).map((c) => c.id);

    // Snapshots are created before the transaction; they are immutable and deduplicated, so a retry is harmless.
    const snapshots = new Map<string, number>();
    for (const slug of await slugsOf(db, courseIds)) {
      try {
        snapshots.set(slug, await getDeckStore().snapshot(slug));
      } catch (err) {
        if (!(err instanceof AppError)) throw err;
        console.warn(`school years: deck ${slug} of ${year.id} cannot be pinned (${err.message})`);
      }
    }

    await db.begin(async (tx) => {
      await tx`
        INSERT INTO school_years (id, archived_at) VALUES (${year.id}, ${now})
        ON DUPLICATE KEY UPDATE archived_at = VALUES(archived_at)
      `;
      for (const [slug, snapshotId] of snapshots) {
        for (const courseId of courseIds) {
          await tx`
            UPDATE course_decks SET pinned_snapshot_id = ${snapshotId}
            WHERE course_id = ${courseId} AND deck_slug = ${slug} AND pinned_snapshot_id IS NULL
          `;
        }
      }
    });
    archived.push(year.id);
  }
  return archived;
}

async function slugsOf(db: SQLInstance, courseIds: string[]): Promise<string[]> {
  const slugs = new Set<string>();
  for (const courseId of courseIds) {
    const rows = await db<{ slug: string }[]>`SELECT deck_slug AS slug FROM course_decks WHERE course_id = ${courseId}`;
    for (const r of rows) slugs.add(r.slug);
  }
  return [...slugs];
}

async function anyTeaches(db: SQLInstance, courses: Course[], email: string): Promise<boolean> {
  for (const c of courses) if (await teachesCourse(db, c, email)) return true;
  return false;
}

export interface DeleteYearResult {
  yearId: string;
  deletedCourses: number;
  rosterFiles: string[];
}

/**
 * Deletes everything SlideBuddy holds about the courses of an archived year and hides the year from
 * the roster (spec §8). The teacher must teach a course of the year. Student sessions that were only
 * needed for these courses are removed too. The JSON files stay; the caller reports them.
 */
export async function deleteSchoolYear(db: SQLInstance, teacherEmail: string, yearId: string): Promise<DeleteYearResult> {
  const roster = getRoster();
  const email = normalizeEmail(teacherEmail);
  const listing = roster?.listing();
  const year = listing?.years.find((y) => y.id === yearId);
  const doomed = listing?.courses.filter((c) => c.schoolYearId === yearId) ?? [];
  if (!roster || !listing || !year || !(await anyTeaches(db, doomed, email))) {
    throw new AppError(404, 'NOT_FOUND', 'School year not found.');
  }
  if (!isArchived(year)) throw new AppError(409, 'NOT_ARCHIVED', 'Only archived school years can be deleted.');

  const ids = doomed.map((c) => c.id);
  // Web-added students count like roster ones, in the year's courses and in all the others.
  const kept = await withAddedStudentsMany(db, listing.courses.filter((c) => c.schoolYearId !== yearId));
  const gone = await withAddedStudentsMany(db, doomed);
  const stillEnrolled = new Set(kept.flatMap((c) => c.students.map((s) => s.email)));
  const orphaned = [...new Set(gone.flatMap((c) => c.students.map((s) => s.email)))].filter((e) => !stillEnrolled.has(e));
  const teacherId = (await db<{ id: number }[]>`SELECT id FROM teachers WHERE email = ${email}`)[0]?.id ?? null;
  const now = new Date();

  await db.begin(async (tx) => {
    await tx`DELETE FROM course_codes WHERE course_id IN ${sql(ids)}`;
    await tx`DELETE FROM course_teachers WHERE course_id IN ${sql(ids)}`;
    await tx`DELETE FROM course_students WHERE course_id IN ${sql(ids)}`;
    await tx`DELETE FROM course_decks WHERE course_id IN ${sql(ids)}`;
    await tx`DELETE FROM course_blocks WHERE course_id IN ${sql(ids)}`;
    await tx`DELETE FROM student_login_requests WHERE course_id IN ${sql(ids)}`;
    await tx`DELETE FROM name_signin_requests WHERE course_id IN ${sql(ids)}`;
    await tx`DELETE FROM presentations WHERE course_id IN ${sql(ids)}`; // participants, runs and answers cascade
    await tx`
      INSERT INTO school_years (id, archived_at, deleted_at, deleted_by) VALUES (${yearId}, ${now}, ${now}, ${teacherId})
      ON DUPLICATE KEY UPDATE deleted_at = VALUES(deleted_at), deleted_by = VALUES(deleted_by)
    `;
    for (let i = 0; i < orphaned.length; i += 500) {
      await tx`DELETE FROM student_sessions WHERE email IN ${sql(orphaned.slice(i, i + 500))}`;
    }
  });
  markYearDeleted(yearId);
  return { yearId, deletedCourses: ids.length, rosterFiles: roster.filesOfYear(yearId) };
}
