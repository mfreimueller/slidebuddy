import type { Migration } from './index.js';

// Students added to a course in the web UI, on top of the roster, (docs/spec-course-students-web.md §2).
const TABLE = 'ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci';

export const MIGRATION_0019_COURSE_STUDENTS: Migration = {
  version: 19,
  name: 'course_students',
  statements: [
    // Keyed by email like the roster; course_id is a roster UUID (no FK). added_by is kept NULL when the teacher is gone.
    `CREATE TABLE IF NOT EXISTS course_students (
      course_id CHAR(36) NOT NULL,
      email     VARCHAR(254) NOT NULL,
      name      VARCHAR(200) NOT NULL,
      last_name VARCHAR(200) NULL,
      added_by  INT UNSIGNED NULL,
      added_at  DATETIME NOT NULL,
      PRIMARY KEY (course_id, email),
      KEY idx_course_students_email (email),
      CONSTRAINT fk_course_students_added_by FOREIGN KEY (added_by) REFERENCES teachers (id) ON DELETE SET NULL
    ) ${TABLE}`,
  ],
};
