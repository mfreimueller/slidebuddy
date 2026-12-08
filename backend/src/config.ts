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
    // Proxies besides loopback/private ranges whose X-Forwarded-For entries are skipped when finding the client address.
    trustedProxies: (env.TRUSTED_PROXIES ?? '')
      .split(',')
      .map((a) => a.trim())
      .filter(Boolean),
    // Enabled sign-in providers (ids from src/auth/registry.ts).
    authProviders: (env.AUTH_PROVIDERS ?? 'email')
      .split(',')
      .map((a) => a.trim().toLowerCase())
      .filter(Boolean),
    // Origin the browser reaches the API on; the redirect URI of redirect providers is built from it.
    // Default: the teacher app's origin, which proxies /api.
    publicApiUrl: env.PUBLIC_API_URL || undefined,
    publicTeacherUrl: env.PUBLIC_TEACHER_URL ?? 'http://localhost:5174',
    publicStudentUrl: env.PUBLIC_STUDENT_URL ?? 'http://localhost:5173',
    // Only read by the import tool (npm run decks:import), as its default <dir>. Relative paths resolve against the process cwd (backend/).
    decksDir: env.DECKS_DIR ?? '',
    // Folder with the theme CSS files, relative to DECKS_DIR.
    decksThemesDir: env.DECKS_THEMES_DIR || 'themes',
    // Folder with the course JSON files. Empty = courses disabled. Holds personal data: keep it outside any repo.
    rosterDir: env.ROSTER_DIR ?? '',
    // Teacher (by email) who owns decks that have no creator: read by migration 17 and as the default owner of imported decks.
    ownershipAdminEmail: (env.OWNERSHIP_ADMIN_EMAIL ?? '').trim().toLowerCase(),
    smtp: {
      host: env.SMTP_HOST ?? '',
      port: Number(env.SMTP_PORT ?? 587),
      user: env.SMTP_USER ?? '',
      pass: env.SMTP_PASS ?? '',
      from: env.SMTP_FROM ?? 'noreply@localhost',
    },
  };
}

// Per-provider policy: AUTH_<ID>_POLICY (existing-only | auto-create) and AUTH_<ID>_ALLOWED_EMAIL_DOMAINS.
export function providerSettings(id: string): { policy: string; allowedEmailDomains: string[] } {
  const key = id.toUpperCase().replace(/[^A-Z0-9]/g, '_');
  return {
    policy: (process.env[`AUTH_${key}_POLICY`] ?? 'existing-only').trim().toLowerCase(),
    allowedEmailDomains: (process.env[`AUTH_${key}_ALLOWED_EMAIL_DOMAINS`] ?? '')
      .split(',')
      .map((d) => d.trim().toLowerCase())
      .filter(Boolean),
  };
}
