// Master data as SlideBuddy sees it. Nothing outside lib/roster/ knows where it comes from
// (JSON files now, PensumSuite later).

export interface SchoolYear {
  /** `2026/27` */
  id: string;
  /** ISO date `YYYY-MM-DD` */
  startsOn: string;
  endsOn: string;
}

export interface Course {
  /** UUID assigned by the master data. Never changes once used. */
  id: string;
  name: string;
  subject: string;
  className: string;
  schoolYearId: string;
  /** Lowercase emails. */
  teachers: string[];
  /** Lowercase emails, sorted by `lastName` (fallback `name`), then `name`. */
  students: { email: string; name: string; lastName?: string | undefined }[];
}

export interface RosterError {
  /** Path relative to the roster folder ('.' for the folder itself). */
  file: string;
  message: string;
}

export interface RosterListing {
  /** Unique years of the valid courses, newest first. */
  years: SchoolYear[];
  courses: Course[];
  errors: RosterError[];
  loadedAt: string;
}

export interface RosterSource {
  /** Re-reads the source; keeps the last good version of a course whose file is broken. */
  reload(): Promise<RosterListing>;
  /** Cached result of the last reload. */
  listing(): RosterListing;
  course(id: string): Course | null;
  coursesOfTeacher(email: string): Course[];
  coursesOfStudent(email: string): Course[];
}

export const normalizeEmail = (email: string): string => email.trim().toLowerCase();
