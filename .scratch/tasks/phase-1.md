# Phase 1 — Scaffold + teacher auth

Plan: `.scratch/plans/slidebuddy-plan.md`. Patterns copied from
`/Users/mf/git/Personal/_work/parsonxam` (same stack, same conventions).

## Tasks

- [x] **T1.1 Repo base**
  - `git init`, `.gitignore` (ParsonXam copy: node_modules, dist, build,
    .svelte-kit, .env*, .scratch, …), `README.md`, `docker-compose.yml`
    (MariaDB 11, db/user/pass `slidebuddy`, :3306, healthcheck, volume).
  - Accept: `docker compose up -d` healthy; initial commit on `main`.

- [x] **T1.2 Backend skeleton**
  - `backend/` package.json (hono, @hono/node-server, mysql2, nodemailer, zod;
    tsx, typescript, vitest; scripts dev/build/start/test/lint/teacher:add),
    tsconfig + tsconfig.build (ES2023, NodeNext, strict,
    noUncheckedIndexedAccess, verbatimModuleSyntax), vitest.config
    (fileParallelism false), `.env.example`.
  - `src/`: index.ts (UTC, migrations, serve), app.ts (CORS on /api/*, health +
    teacher auth routes, NOT_FOUND + AppError handler), config.ts (lazy env),
    errors.ts, db/sql.ts (tagged-template layer + raw/sql fragments + begin),
    db/connection.ts (getDb/setDb/resetDb, createTestDb/dropTestDb),
    db/migrate.ts + migrations/index.ts + 0001_teachers_and_auth,
    lib/http.ts (parseJson, clientIp), middleware/cors.ts, routes/health.ts.
  - Tests: helpers.ts (useTestDb, signedInTeacher), health, migrate, cors.
  - Accept: `npm test` green against docker MariaDB, `npm run lint` clean.

- [x] **T1.3 Teacher magic-link auth (backend)**
  - lib/token.ts, lib/hash.ts, lib/mailer.ts (SMTP or console, setMailSender),
    lib/rate_limit.ts (hit/rateLimit + failure counters), lib/teachers.ts
    (normaliseEmail, addTeacher), lib/teacher_auth.ts (requestLoginLink 15 min,
    verifyLoginLink atomic claim, createSession 30 d, deleteSession),
    middleware/teacher_auth.ts (Bearer), routes/teacher_auth.ts
    (request-link 202 always + rate limits, verify, logout, /me),
    scripts/add_teacher.ts.
  - Tests: teacher_auth (unknown vs known address, one-time link, expiry,
    concurrent claim, bearer required, logout, hashed storage), teachers.
  - Accept: tests green; dev mail prints sign-in link to console.

- [x] **T1.4 Teacher SPA scaffold**
  - SvelteKit static SPA, port 5174, `/api` proxy, adapter fallback
    index.html, runes forced, `#lib` imports alias, app.css tokens + fonts
    (Inter/JetBrains Mono), favicon, Logo (SlideBuddy), Button, TextField,
    AuthShell.
  - lib/api.ts (ApiError, bearer, 401→login), lib/auth.svelte.ts
    (`slidebuddy.teacher.session` localStorage).
  - Routes: root layout, `/` → `/sets`, (auth) login + login/sent +
    auth/verify, (app) layout (guard + sidebar + sign out) with `/sets`
    placeholder page (empty state, milestone 2).
  - static/.htaccess (Uberspace SPA rewrite, /api excluded), robots.txt.
  - Accept: `npm run check` + `npm run build` clean; sign-in flow works
    end-to-end against local backend (console mail).

- [x] **T1.5 Student SPA scaffold (GitHub Pages)**
  - SvelteKit static SPA, port 5173, `/api` proxy, adapter fallback 404.html,
    BASE_PATH support (`/slidebuddy` on Pages), runes forced, `#lib` alias,
    same design tokens, mobile-first.
  - lib/api.ts (participant bearer, default no auth), lib/session.svelte.ts
    (`slidebuddy.student.token` localStorage; reconnect-safe).
  - Routes: root layout, `/` landing with 6-char code entry form (join wiring
    is milestone 3; form validates format only for now).
  - Accept: `npm run check` + `npm run build` clean (with and without
    BASE_PATH).

- [x] **T1.6 Phase verification**
  - All backend tests green, both SPAs check + build, dev servers boot,
    README instructions accurate. Update this checklist.
  - Verified live: request-link → console mail → verify → /me → logout → 401;
    dev teacher `dev@school.edu` exists in the local DB; student `/api` proxy
    reaches the backend; student build works with `BASE_PATH=/slidebuddy`.

## Notes

- Ports: API 3000, student 5173, teacher 5174 (ParsonXam parity; don't run both
  projects' docker compose at once — same :3306).
- DB naming: `slidebuddy`, test DBs `slidebuddy_test_<uuid>`.
- No exercise/session tables yet — migrations start at 0001 teachers_and_auth;
  sets/sessions/participants/answers arrive in milestones 2–4.
- `npm audit` (backend) reports the same advisories as ParsonXam's pinned
  versions: vitest 3/tinypool (dev-only), zod 3 (oversized-collection DoS),
  @hono/node-server serveStatic (unused here). Address in milestone 5:
  add a request body size limit, consider vitest 5 / zod 4 upgrades.
