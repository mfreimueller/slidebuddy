// Read lazily so tests can change process.env between files.
export function config() {
  const env = process.env;
  return {
    port: Number(env.PORT ?? 3000),
    databaseUrl: env.DATABASE_URL ?? 'mysql://slidebuddy:slidebuddy@localhost:3306/slidebuddy',
    testAdminUrl: env.TEST_DATABASE_ADMIN_URL ?? 'mysql://root:rootpassword@localhost:3306/mysql',
    allowedOrigins: (env.ALLOWED_ORIGINS ?? '')
      .split(',')
      .map((o) => o.trim())
      .filter(Boolean),
    publicTeacherUrl: env.PUBLIC_TEACHER_URL ?? 'http://localhost:5174',
    publicStudentUrl: env.PUBLIC_STUDENT_URL ?? 'http://localhost:5173',
    // Relative paths resolve against the process cwd (backend/). Empty = not configured.
    decksDir: env.DECKS_DIR ?? '',
    // Folder with the theme CSS files, relative to DECKS_DIR.
    decksThemesDir: env.DECKS_THEMES_DIR || 'themes',
    decksGitSshCommand: env.DECKS_GIT_SSH_COMMAND ?? '',
    // Folder with the course JSON files. Empty = courses disabled. Holds personal data: keep it outside any repo.
    rosterDir: env.ROSTER_DIR ?? '',
    smtp: {
      host: env.SMTP_HOST ?? '',
      port: Number(env.SMTP_PORT ?? 587),
      user: env.SMTP_USER ?? '',
      pass: env.SMTP_PASS ?? '',
      from: env.SMTP_FROM ?? 'noreply@localhost',
    },
  };
}
