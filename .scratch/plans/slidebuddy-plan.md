# SlideBuddy — Plan

Agreed with the user on 2026-11-23. Small Kahoot-like web app for interactive
phases ("Wissensfestigung") during classroom presentations.

## Product idea

- Teacher shows a QR code (URL + short code) at the start of a presentation.
- Students join via QR or by entering the code manually; they enter a name or
  stay anonymous (teacher setting per exercise set).
- During the presentation the teacher unlocks exercises step by step:
  Parsons puzzles, multiple choice, short text input (checked against a set of
  accepted answers). Exercise types must be easy to extend.
- Teacher dashboard shows live: who is online, who answered, answer
  distribution — for monitoring and plenary reflection.

## Locked decisions

1. **Fresh code per presentation.** Reusable **exercise sets** (templates) are
   instantiated into **sessions** (one per presentation, per class).
2. **Teacher-paced**: teacher opens/closes each exercise; students wait in a
   lobby, answer while active.
3. **Polling** for all live updates (~2 s). No WebSockets/SSE.
4. **Aggregate-only dashboard by default.** Names/per-student answers only in
   the internal teacher view + JSON export (personal "Mitarbeit" notes).
5. **Re-submission allowed** while a question is open; latest answer counts.
6. **No instant verdict for students**: they see "answer received"; correctness
   and distribution are revealed when the teacher closes the question.
7. No student accounts, no leaderboard/gamification.

## Data model

```
Teacher ──< ExerciseSet (template)     reusable; exercises + named|anonymous
              └──< Session (run)       fresh 6-char code; lobby→running→ended
                     ├──< Participant  hashed token, name or "Student N",
                     │                 last_seen heartbeat, kickable
                     └──< Answer       one per participant × exercise (upsert),
                                       raw payload + server-computed correctness
```

- Session inherits name mode from the set, overridable at start.
- "Online" = polled within ~10 s. Sweeper deletes old sessions after N days.

## Exercise extensibility

Discriminated union `type: "mc" | "text" | "parsons"` (+ later types).
Adding a type = exactly three touchpoints:

1. zod schema for the payload (backend, shared types)
2. grader + aggregator (backend): `grade(answer)`, `aggregate(answers)`
3. Svelte renderer (student) + result widget (teacher dashboard)

- **Server-side grading**: correct answers never reach the browser; dashboard
  aggregation comes for free.
- `text`: normalization (trim, case-fold, whitespace collapse) + accepted set.
- `parsons`: reuse ParsonXam puzzle JSON format + `svelte-dnd-action` component;
  line kind first, template kind as fast follow.

## Flow & API sketch

Per exercise: `waiting → active (teacher opens) → closed (aggregates shown) → next`.
Student UI = waiting room that swaps in the active task; `GET /s/:code/state`
poll doubles as heartbeat.

- Student: `POST /s/:code/join`, `GET /s/:code/state`, `POST /s/:code/answer`
- Teacher: set CRUD + JSON import; `POST /sessions` (from set);
  `open/close exercise`, `end`, `lock join`, `kick`;
  `GET /sessions/:id/dashboard` (online count, answered count, distribution,
  per-student matrix — names only here).
- Session end: JSON export for Mitarbeit notes.

## Stack & hosting (identical to ParsonXam)

- `backend/`: Hono + @hono/node-server, MySQL/MariaDB (mysql2, custom tagged-
  template SQL layer), zod, nodemailer, vitest. TS strict, NodeNext, Node >= 20.
- `teacher/`: SvelteKit 5 static SPA (adapter-static, fallback index.html,
  runes forced), port 5174. Hosted on Uberspace next to the API (`.htaccess`).
- `student/`: SvelteKit 5 static SPA (adapter-static, fallback 404.html,
  BASE_PATH for GitHub Pages), port 5173. **Hosted on GitHub Pages.**
- Local: docker-compose MariaDB 11 on :3306; API on :3000; vite proxies `/api`.
- Teacher auth: magic sign-in link via email (console mail in dev), hashed
  tokens, 15 min link / 30 d session. Teachers added via CLI script.
- QR code generated client-side in the teacher lobby view (URL + code).
- Patterns copied from `/Users/mf/git/Personal/_work/parsonxam` (copy first,
  extract shared packages later only if it hurts).

## Milestones

1. **Scaffold** — three packages following ParsonXam patterns, migrations,
   teacher magic-link auth. → `.scratch/tasks/phase-1.md`
2. **Sets** — CRUD + JSON import with zod validation for mc/text/parsons-line;
   authoring skill for generating exercise JSON.
3. **Sessions & lobby** — start from set, QR + code, join (named/anonymous),
   waiting room, presence.
4. **The loop** — open/close exercises, submit + grade, live aggregate
   dashboard + per-student view.
5. **Classroom hardening** — lock/kick, reconnect polish, result export,
   sweeper/retention.

## Workflow

Trunk-based: one short-lived branch per task from `.scratch/tasks/`, atomic
commits (`feat:`, `fix:`, `test:`, `docs:`, `chore:`), merged to `main` when
tests and lint pass. (ParsonXam convention.)
