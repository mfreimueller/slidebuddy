# Phase 3 — Sessions & lobby

Plan: `.scratch/plans/slidebuddy-plan.md`. A session instantiates a set for one
presentation: fresh 6-char code + QR, students join (named/anonymous), wait in
a lobby, presence via polling. Opening exercises + answers is phase 4.

## Design decisions

- Session **snapshots** title, name mode and the exercise array at start;
  later set edits never touch running sessions.
- Codes: ParsonXam alphabet (no O/0/I/1), 6 chars, unique per session.
- Status: `lobby → running → ended` (end idempotent). `current_exercise_id`
  and the per-exercise phase arrive in phase 4.
- Participants: hashed bearer token (reconnect-safe), label = cleaned name or
  `Student N` (join order). Duplicate names allowed. `last_seen_at` updated by
  the state poll; **online = seen within 10 s**. Kick = flag, token rejected
  with 403 KICKED.
- Join can be locked by the teacher; already-joined students keep polling.
- Guess protection: failure-counted per IP (ParsonXam pattern) — successful
  joins/lookups never limited (whole class shares one school IP).
- QR generated client-side in the teacher UI (`qrcode` pkg), encodes
  `VITE_STUDENT_URL/?code=XXXXXX` (default http://localhost:5173).

## Tasks

- [x] **T3.1 Migration + session/participant libs**
  - `0003_sessions_and_participants`, `lib/access_code.ts` (ParsonXam copy),
    `lib/sessions.ts` (create with unique code + snapshot, list, requireAccess,
    findByCode, setStatus, setJoinLocked), `lib/participants.ts` (cleanName,
    join, findByToken, heartbeat, list with online, kick).
  - Accept: lint clean, migrations test covers new tables.

- [x] **T3.2 Teacher sessions API + tests**
  - `routes/sessions.ts`: POST / (from set, nameMode override), GET /,
    GET /:id (session + participants, the polling endpoint), POST /:id/start,
    POST /:id/end, POST /:id/lock, POST /:id/participants/:pid/kick.
  - Tests: snapshot isolation, code shape, transitions (start only from lobby,
    end idempotent), lock, kick, ownership 404.

- [x] **T3.3 Student API + tests**
  - `middleware/student_auth.ts` (participant bearer, kicked → 403),
    `routes/student.ts`: POST /lookup, POST /join (name required in named
    mode, auto-label otherwise), GET /sessions/:code/state (heartbeat).
  - Tests: unknown code + guess limit, ended 410, locked 403, named/anonymous
    join, state heartbeat, kicked, token of another session, reconnect.

- [x] **T3.4 Teacher UI: live session page**
  - Set detail: "Start session" dialog (name mode override) → /sessions/[id].
  - `/sessions` list + nav item; `/sessions/[id]`: code + QR, status badge,
    start/end/lock controls, participant list (online dot, kick), 2 s polling.
  - `qrcode` dependency, `teacher/.env.example` (VITE_STUDENT_URL, VITE_API_URL).
  - Accept: check + build clean.

- [x] **T3.5 Student UI: join flow + waiting room**
  - Session store: {token, code, label} in localStorage.
  - `/`: code → lookup → name step (named mode) → join → /session; resume
    existing participation on load; friendly errors.
  - `/session`: 2 s state poll (heartbeat), waiting/running/ended/kicked
    screens, "Not you? Leave".
  - Accept: check + build clean (with BASE_PATH too).

- [x] **T3.6 Phase verification**
  - All tests green, both SPAs check + build, live smoke: create session →
    lookup/join via HTTP → state poll shows participant online in teacher
    endpoint → kick → 403. Update checklist.
  - Verified live: session from Demo set (code AWJXG7) → lookup 200 →
    anonymous join "Student 1" → state 200 → teacher view online=true →
    kick → 403 KICKED → end → lookup 410 SESSION_ENDED.
    75 backend tests green; both SPAs check + build (incl. BASE_PATH).
  - Gotchas learned: Svelte snippets don't inherit template null-narrowing;
    a local variable named `state` collides with the `$state` rune.
