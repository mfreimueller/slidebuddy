import type { Migration } from './index.js';

// Email-only sign-in (docs/spec-email-signin.md): a login request may have no course (NULL = "any course the
// student may use"). Existing rows are unchanged. Rerun-safe (MODIFY to the same definition is a no-op).
export const MIGRATION_0021_EMAIL_ONLY_SIGNIN: Migration = {
  version: 21,
  name: 'email_only_signin',
  statements: [`ALTER TABLE student_login_requests MODIFY course_id CHAR(36) NULL`],
};
