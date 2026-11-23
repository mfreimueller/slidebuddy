import type { Migration } from './index.js';

// Exercises are a JSON array validated by lib/exercises.ts; sessions snapshot it at start.
export const MIGRATION_0002_EXERCISE_SETS: Migration = {
  version: 2,
  name: 'exercise_sets',
  statements: [
    `CREATE TABLE exercise_sets (
      id         INT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
      teacher_id INT UNSIGNED NOT NULL,
      title      VARCHAR(120) NOT NULL,
      name_mode  ENUM('named', 'anonymous') NOT NULL DEFAULT 'named',
      exercises  JSON NOT NULL,
      created_at DATETIME NOT NULL,
      updated_at DATETIME NOT NULL,
      KEY idx_sets_teacher (teacher_id),
      CONSTRAINT fk_sets_teacher FOREIGN KEY (teacher_id) REFERENCES teachers (id) ON DELETE CASCADE
    ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci`,
  ],
};
