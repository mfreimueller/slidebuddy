# SlideBuddy

A gated presentation tool for the classroom: students follow the teacher's Marp slides on their own
devices — but only up to the slide before the one on the projector (the title slide is shared; the last
slide unlocks once the teacher reaches it). Exercise
slides (Parsons puzzles, multiple choice, short text) are part of the deck; the teacher starts them and
students are pulled in.

**Teacher manual (German): [Handbuch](https://mfreimueller.github.io/slidebuddy/handbuch/)**: how to use SlideBuddy in class and how to set it up, with screenshots.

- **Courses**: each course (subject × class × school year) has **one long-lived code** (e.g. posted in Moodle).
  Students sign in once with their school email (link or PIN by mail) and then see their courses: join a
  running presentation without a code, or **review** the unlocked slides of each deck (no exercises, PDF export).
  Teachers assign decks per course, set how far each deck is unlocked, and can revoke single students.
- **Participation**: per course presentation the teacher sees who joined and how many exercises each student
  answered (CSV export). Data is kept until the school year is deleted.
- **Deck editor**: teachers create and edit decks in the app. A form per slide type (title, bullets, code, image,
  two columns, background, exercises with builders for multiple choice, text answer, Parsons puzzle and open
  question) with a live preview, plus a Markdown mode for a slide or the whole deck. Edits save automatically; a
  running presentation keeps the version it started with. Decks are plain Marp Markdown underneath.
- **Import and download**: the import tool bulk-loads a checkout of a deck repo into the database. Every deck can be
  downloaded as `.md` or `.zip` (Markdown plus images), and **Download all (.zip)** on the deck list exports every
  deck and theme in the layout the import tool reads: a safety net and a way back into git.
- **Ad-hoc presentations** still work: a QR code / short live code, anonymous, results deleted at the end;
  afterwards a revocable review code can be created.
- Classes, courses and students come from JSON files ([`docs/roster.md`](docs/roster.md)) until PensumSuite
  provides them.

- Spec (courses): [`docs/spec-courses.md`](docs/spec-courses.md); roster files: [`docs/roster.md`](docs/roster.md)

- Spec: `.scratch/plans/presentation-spec.md`, tasks: `.scratch/tasks/phase-presentations.md`
- Design: Figma "SlideBuddy UI", page "Screens – Presentations"; tokens in `.scratch/plans/design-tokens.md`
- Decks: stored in the database. The import tool (`npm run decks:import -- <dir> [--themes <dir>] [--dry-run] [--force]
  [--pins-from-git]` in `backend/`) bulk-loads a checkout of the deck repo: every folder with a `deck.md` (at any
  depth, e.g. `POS/3xHIF/06_TDD_FIRST/deck.md`, + images) is a deck; theme CSS lives in `themes/` or `DECKS_THEMES_DIR`;
  `slug:` in the front matter keeps course assignments stable when folders move. Re-run it after editing in git (decks
  edited in the app since are skipped unless `--force`). Locally `npm run decks:import -- fixtures/decks` (pilot deck
  `06-tdd-first`). Details: `docs/deployment.md` steps 2 and 3b; spec: `docs/spec-deck-editor.md`.
- Deployment (Uberspace + GitHub Pages): [`docs/deployment.md`](docs/deployment.md)
- Original plan (exercise sets era): `.scratch/plans/slidebuddy-plan.md`
- `.claude/skills/create-deck-exercises/` – skill (format, rules, validator) for agents that write `exercise` blocks into Marp decks
- Sibling project / pattern source: [ParsonXam](https://github.com/mfreimueller/ParsonXam)

## Packages

| Folder | What | Hosted on |
|---|---|---|
| `backend/` | Hono API + MySQL | Uberspace or similar (`<your domain>/api`) |
| `teacher/` | Teacher SPA (decks, control panel, presenter view, review codes) | Uberspace or similar (`<your domain>`) |
| `student/` | Student SPA (join, gated slide viewer, exercises, review + PDF) | GitHub Pages (`<owner>.github.io/slidebuddy`) |
| `student/manual/` | Teacher manual (German, VitePress); screenshots from `scripts/manual-screenshots/` | GitHub Pages, same site (`/handbuch/`) |

## CLI for agents (`cli/`)

`slidebuddy` pulls a deck into a folder, lets you (or Claude Code) edit it as plain files and pushes it back
(spec: [`docs/spec-agent-access.md`](docs/spec-agent-access.md) §4). Node >= 20, no dependencies.

```bash
node cli/slidebuddy.mjs help                 # or: cd cli && npm link, or alias slidebuddy='node /path/to/cli/slidebuddy.mjs'
# on the server: npm run agent-token create you@school.edu "laptop"   (prints the token once)
slidebuddy login https://your.domain                    # in your own terminal; asks for the token without showing it
slidebuddy list
slidebuddy pull my-deck && cd my-deck                   # or: slidebuddy new --title "New deck"
# edit deck.md and images/, then
slidebuddy check && slidebuddy preview --all            # PNGs in .slidebuddy/preview/ (needs Chrome, CHROME_PATH)
slidebuddy push                                         # server changed? pull --merge, resolve markers, push again
```

The config (`~/.config/slidebuddy/config.json`, mode 0600) holds the token; `SLIDEBUDDY_URL` / `SLIDEBUDDY_TOKEN`
override it. Agents cannot delete, rename or assign decks; every version they replace is kept in the deck history.
**Working copies contain the exercise solutions**: keep them out of public repositories (`.slidebuddy/` is ignored).
Tests: `node --test cli/test/*.test.mjs` (`node --test cli/` does not find them on Node 22).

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

`.env.example` sets `ROSTER_DIR=fixtures/roster` (three fixture students per course) and
`PUBLIC_STUDENT_URL=http://localhost:5173`.

Without SMTP configured (`SMTP_HOST` empty), mails are printed to the backend console instead of being sent
(teacher and student sign-ins alike). To sign in as a fixture student:

1. Teacher app (`localhost:5174`, sign in as `teacher@example.org`, created with `npm run teacher:add`) →
   Courses → open `POS 3EHIF` → copy the course code.
2. Student app (`localhost:5173`): enter the code, then `max.muster@example.org`.
3. Look at the `npm run dev` output: the "mail to max.muster@example.org" block contains the sign-in link
   (open it in the browser) and the 6-digit PIN (type it on the "Check your mail" page).

See [`docs/roster.md`](docs/roster.md) for the fixture format.

## Workflow

Trunk-based: one short-lived branch per task from `.scratch/tasks/`, atomic
commits (`feat:`, `fix:`, `test:`, `docs:`, `chore:`), merged into `main` when
tests and lint pass.

## Licence

[PolyForm Noncommercial License 1.0.0](LICENSE). Noncommercial use, including use by schools and teachers, is allowed. Commercial use requires permission: contact the repository owner via their GitHub profile.
