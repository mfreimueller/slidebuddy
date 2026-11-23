# SlideBuddy

Kahoot-like live checks during classroom presentations: students join with a
QR code / short code, the teacher unlocks small exercises (Parsons puzzles,
multiple choice, short text) step by step and watches answers arrive live.

- Plan: `.scratch/plans/slidebuddy-plan.md` (local)
- Task lists: `.scratch/tasks/` (local)
- `.claude/skills/create-exercise-json/` – skill (format, rules, validator) for agents that write exercise JSON files to import on the set page
- Sibling project / pattern source: [ParsonXam](../parsonxam)

## Packages

| Folder | What | Hosted on |
|---|---|---|
| `backend/` | Hono API + MySQL | Uberspace or similar (`<your domain>/api`) |
| `teacher/` | Teacher SPA (sets, sessions, live dashboard) | Uberspace or similar (`<your domain>`) |
| `student/` | Student SPA (join, lobby, exercises) | GitHub Pages (`<owner>.github.io/slidebuddy`) |

## Local development

```bash
docker compose up -d            # MariaDB on :3306
cd backend
cp .env.example .env
npm install
npm run dev                     # API on :3000
npm test                        # needs the database above
npm run teacher:add you@school.edu "Your Name"

cd teacher && npm install && npm run dev   # teacher SPA on :5174
cd student && npm install && npm run dev   # student SPA on :5173
```

Without SMTP configured, sign-in mails are printed to the backend console.

## Workflow

Trunk-based: one short-lived branch per task from `.scratch/tasks/`, atomic
commits (`feat:`, `fix:`, `test:`, `docs:`, `chore:`), merged into `main` when
tests and lint pass.
