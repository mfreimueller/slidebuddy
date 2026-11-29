# SlideBuddy

A gated presentation tool for the classroom: students join a lesson with a QR code / short
code and follow the teacher's Marp slides on their own devices — but only up to the slide before the
one on the projector (the title slide is shared). Exercise slides (Parsons puzzles, multiple choice,
short text) are part of the deck; the teacher starts them and students are pulled in. Results are
anonymous on the projector and deleted when the presentation ends. Afterwards a revocable review code
(e.g. for Moodle) unlocks a range of the deck, without exercise slides, with PDF export.

- Spec: `.scratch/plans/presentation-spec.md`, tasks: `.scratch/tasks/phase-presentations.md`
- Design: Figma "SlideBuddy UI", page "Screens – Presentations"; tokens in `.scratch/plans/design-tokens.md`
- Decks: a git repo with `themes/*.css` and `decks/<slug>/deck.md` (+ images), cloned on the server at
  `DECKS_DIR`; "Sync now" in the teacher app runs `git pull --ff-only`. Locally `DECKS_DIR=fixtures/decks`
  (pilot deck `06-tdd-first`).
- Deployment (Uberspace + GitHub Pages): [`docs/deployment.md`](docs/deployment.md)
- Original plan (exercise sets era): `.scratch/plans/slidebuddy-plan.md`
- `.claude/skills/create-deck-exercises/` – skill (format, rules, validator) for agents that write `exercise` blocks into Marp decks
- Sibling project / pattern source: [ParsonXam](../parsonxam)

## Packages

| Folder | What | Hosted on |
|---|---|---|
| `backend/` | Hono API + MySQL | Uberspace or similar (`<your domain>/api`) |
| `teacher/` | Teacher SPA (decks, control panel, presenter view, review codes) | Uberspace or similar (`<your domain>`) |
| `student/` | Student SPA (join, gated slide viewer, exercises, review + PDF) | GitHub Pages (`<owner>.github.io/slidebuddy`) |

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
