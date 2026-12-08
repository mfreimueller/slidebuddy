# Deployment

SlideBuddy has three parts:

| Part | What | Where |
|---|---|---|
| `backend/` | Node API (Hono) + MariaDB, serves slides only as far as they are unlocked | Uberspace, under `https://<domain>/api` |
| `teacher/` | Teacher app (static files) | Uberspace, `https://<domain>/` |
| `student/` | Student app (static files) and teacher manual (`student/manual/`) | GitHub Pages, `https://<owner>.github.io/<repo>/` (manual under `/handbuch/`) |
| deck repo | Your private repo: any folder with a `deck.md` is a deck, plus a theme folder | imported into the database with `decks:import`; afterwards the database is the source of truth |

The guide targets **Uberspace 7** (`uberspace web backend`, supervisord services). Placeholders:

| Placeholder | Meaning | Example |
|---|---|---|
| `<user>` | your Uberspace account name | `mf` |
| `<server>` | your Uberspace host | `xyz.uberspace.de` |
| `<domain>` | the domain for backend + teacher app | `slidebuddy.example.org` or `<user>.uber.space` |
| `<owner>` | your GitHub user | — |
| `<decks-repo>` | the private deck repository | `<owner>/slidebuddy-decks` |

> **Already deployed an older SlideBuddy (exercise sets / sessions)?** Migration `0005` runs automatically on the
> first start of the new backend and **drops the old exercise sets, sessions, participants and answers**.
> Teachers are kept. If you want to keep old exercise sets, export them first (see step 0).

> **Upgrading to courses?** Migration `0006` runs automatically on the first start of the new backend. It is
> additive (new tables and columns, no data is dropped); existing review codes keep working. Courses stay
> disabled until you set `ROSTER_DIR` (step 3).

---

## Deploying with the scripts

After the one-time server setup below (steps 1-3), the backend and the teacher app are deployed from your
machine with two scripts. One-time: `cp .deploy.env.example .deploy.env` (gitignored) and fill in

| Variable | Meaning |
|---|---|
| `DEPLOY_TARGET` | SSH login, `<user>@<server>` (can also be the first argument of a script) |
| `DEPLOY_DOMAIN` | `<domain>` of the API and the teacher app |
| `DEPLOY_STUDENT_URL` | public URL of the student app, `https://<owner>.github.io/<repo>` (teacher script only; baked into join links and QR codes) |

Values in the environment override `.deploy.env`. Then, on every update:

```bash
scripts/deploy-backend.sh      # npm ci, lint, tests, build -> rsync to ~/slidebuddy/backend -> restart service "slidebuddy"
scripts/deploy-teacher.sh      # npm ci, check, tests, build -> rsync to the document root
```

- The backend script runs the tests first; they need the local MariaDB (`docker compose up -d mariadb`) and the
  script stops with a hint if it is not reachable. `SKIP_TESTS=1 scripts/deploy-backend.sh` skips them with a loud
  warning (hotfixes only).
- The backend script uploads `dist/` (with `--delete`) and the package files, runs `npm ci --omit=dev` on the
  server and restarts the service; migrations run on start. It never touches `backend/.env`, the roster folder or
  the deck checkout used for imports.
- The teacher script syncs `build/` (including `.htaccess`) with `--delete` into `/var/www/virtual/<user>/<domain>/`
  if that folder exists (own domain added with `uberspace web domain add`), otherwise into `~/html`, and prints
  which one it used.
- The student app is **not** deployed by a script: GitHub Actions publishes it to GitHub Pages (step 5).

---

## 0. Backup (only when upgrading an existing installation)

```bash
ssh <user>@<server>
mysqldump <user>_slidebuddy > ~/slidebuddy-backup-$(date +%F).sql
supervisorctl stop slidebuddy        # if the old service is called like that
```

## 1. Prepare the Uberspace

```bash
ssh <user>@<server>

# Node 22 (backend needs >= 20.6 for --env-file; 22 is what CI and development use)
uberspace tools version list node
uberspace tools version use node 22
node -v

# Database (MariaDB is preinstalled; your credentials are in ~/.my.cnf,
# database names must start with "<user>_")
mysql -e "CREATE DATABASE IF NOT EXISTS <user>_slidebuddy CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci"
grep -A3 '\[client\]' ~/.my.cnf      # note user + password for DATABASE_URL

# Optional: own domain (needs DNS A/AAAA records pointing to the Uberspace host,
# `uberspace web domain add` prints the IPs)
uberspace web domain add <domain>

# Sender address for the sign-in mails
uberspace mail user add slidebuddy    # → slidebuddy@<user>.uber.space, asks for a password
```

## 2. Deck repository (private) and the import

Decks live in the **database**. The deck repository is only the source of the (re-runnable) **import**: the
import tool reads a local checkout of it and loads the decks, their images and the themes into the database.
No deploy key and no git on the server are needed to run SlideBuddy; the checkout is only needed while you
import (on your machine or on the Uberspace).

The deck repository should be **private**: `deck.md` contains the exercise solutions.

SlideBuddy works with any layout, for example your lectures repository. **Every folder that contains a file named
`deck.md` is a deck**, at any depth; the folder is the deck folder (images are referenced relative to it, other files
such as AsciiDoc or PDFs are ignored). Hidden folders (`.git`, `.claude`, …) and `node_modules` are skipped.

```
resources/slidebuddy-themes/spengergasse.css   # starts with /* @theme spengergasse */
POS/3xHIF/06_TDD_FIRST/deck.md                 # front matter: marp: true, theme: spengergasse, title: …, slug: pos-tdd-first
POS/3xHIF/06_TDD_FIRST/meme.jpg
POS/3xHIF/06_TDD_FIRST/lesson.adoc             # ignored
```

- **Slug.** Courses refer to a deck by its slug. Put `slug: <name>` (a-z, 0-9, `-`) into the front matter: it keeps
  working when you rename or move the folder. Without it the slug is derived from the folder path (lowercase, `_` and
  spaces become `-`, folders joined by `-`, other characters dropped): `POS/3xHIF/06_TDD_FIRST` becomes
  `pos-3xhif-06-tdd-first`, and moving that folder changes the slug, which breaks course assignments.
- **Duplicates.** If two decks end up with the same slug, both are reported as errors by the import and neither is
  imported until one gets a different `slug:`.
- **Old layout.** `decks/<slug>/deck.md` still works and keeps exactly `<slug>`.
- **Themes.** CSS files (each starting with `/* @theme name */`) are read from `themes/` by default. If they live
  elsewhere, pass `--themes <folder>` (relative to the deck folder) or set `DECKS_THEMES_DIR`, e.g.
  `resources/slidebuddy-themes`.

You can start by copying `backend/fixtures/decks/` from this repo (Spengergasse theme and the pilot deck).

Check your exercise blocks before importing:
`node .claude/skills/create-deck-exercises/validate.mjs POS/3xHIF/06_TDD_FIRST/deck.md`

How to run the import is described in step 3b, after the backend is set up.

## 3. Backend

The server only needs the built output, which `scripts/deploy-backend.sh` uploads (no git checkout of the
app code is required). Create the folder:

```bash
mkdir -p ~/slidebuddy/backend
```

Create `~/slidebuddy/backend/.env`:

```ini
PORT=3000
# URL-encode special characters in the password (e.g. @ → %40)
DATABASE_URL=mysql://<user>:<db-password>@localhost:3306/<user>_slidebuddy
# Browser origins allowed to call the API: the student app on GitHub Pages (origin only, no path)
# and the teacher app.
ALLOWED_ORIGINS=https://<owner>.github.io,https://<domain>
# Where sign-in links point
PUBLIC_TEACHER_URL=https://<domain>
PUBLIC_STUDENT_URL=https://<owner>.github.io/slidebuddy
# Proxies in front of the backend whose X-Forwarded-For entries are skipped when finding the client address, besides
# loopback/private/link-local addresses (always trusted). Comma-separated exact addresses. Empty on Uberspace.
TRUSTED_PROXIES=
# Course files (see "Roster folder" below); empty = courses disabled, only ad-hoc presentations
ROSTER_DIR=/home/<user>/slidebuddy-roster
# Teacher who owns decks that have no creator (see "Deck ownership" below)
OWNERSHIP_ADMIN_EMAIL=<your-teacher-email>
# Sign-in mails (Uberspace mail account from step 1)
SMTP_HOST=<server>
SMTP_PORT=587
SMTP_USER=slidebuddy@<user>.uber.space
SMTP_PASS=<mail-password>
SMTP_FROM="SlideBuddy <slidebuddy@<user>.uber.space>"
# Optional, only read by the deck import tool: default folder of the deck repo checkout and the theme
# folder inside it (default: themes). The running server does not use them.
DECKS_DIR=/home/<user>/slidebuddy-decks
DECKS_THEMES_DIR=resources/slidebuddy-themes
```

```bash
chmod 600 ~/slidebuddy/backend/.env
```

### Roster folder (courses, classes, students)

Courses, classes and students are read from JSON files (format: [`roster.md`](roster.md)). The files contain
personal data, so keep them **outside** the web root (`~/html`), **outside** the deck repo and the SlideBuddy
checkout, and never in git:

```bash
mkdir -p ~/slidebuddy-roster
chmod 700 ~/slidebuddy-roster            # only your user can read it
```

Upload or update files from your machine (one folder per school year by convention):

```bash
rsync -av roster/ <user>@<server>:slidebuddy-roster/
# or: scp roster/2026-27/pos-3ehif.json <user>@<server>:slidebuddy-roster/2026-27/
# then lock the permissions down (macOS' built-in openrsync has no --chmod):
ssh <user>@<server> 'find ~/slidebuddy-roster -type d -exec chmod 700 {} + && find ~/slidebuddy-roster -type f -exec chmod 600 {} +'
# check: ls -lR ~/slidebuddy-roster   (folders drwx------, files -rw-------)
```

Changes are picked up when you click **Reload roster** on the Courses page, or automatically on the next load
of the courses page. Student sign-ins (and a signed-in student's course list) pick up changed files by
themselves as well (the backend compares file modification times). No restart needed. A broken file shows an
error with its file name and keeps its last good version.

Teacher emails in the files must match the teacher login: every teacher listed in a file also needs an account
(`npm run teacher:add`, or `node --env-file=.env dist/scripts/add_teacher.js …` as below), otherwise they cannot
sign in to see the course.

**Mail check (do this before the first lesson):** students receive their sign-in link and PIN at their school
address, and school mail systems may filter the Uberspace sender as spam. Create a test course whose only student
is your own address, enter its course code in the student app and check that the mail arrives (and not in the
spam folder). If it does not, ask the school IT to allow the sender. Greylisting only delays mails (links stay valid for 60
minutes); in the lesson the teacher can open **Allow sign-in by name** on the course page so students without the
mail pick their name from the list for a few minutes.

Run it as a supervisord service — `~/etc/services.d/slidebuddy.ini`:

```ini
[program:slidebuddy]
directory=%(ENV_HOME)s/slidebuddy/backend
command=node --env-file=.env dist/index.js
autostart=yes
autorestart=yes
startsecs=10
```

```bash
supervisorctl reread
supervisorctl update                     # fails until the first deploy: there is no dist/ yet
```

Now deploy the code from your machine (see "Deploying with the scripts"): `scripts/deploy-backend.sh`. Then:

```bash
supervisorctl status slidebuddy          # RUNNING
supervisorctl tail slidebuddy            # "slidebuddy-backend listening on :3000"
```

Database migrations run automatically at every start.

**Upgrading to one exercise per slide?** Migration `0010` runs on the first start of the new backend and rewrites every
deck that has slides with several exercises into one slide per exercise (the deck gets a new revision; its
`updated_at`/`updated_by` stay). A deck is only rewritten if the result still renders, has at most one exercise per slide and
the same exercises in the same order; any other deck is left as it is and logged (`deck split: <slug> left as is (...)`).
Slide numbers that are read against the current deck move with it: the unlock point of course decks that are not pinned to a snapshot
and the last slide of review codes (an exercise or dashboard slide maps to the last of the slides it became). Presentations that
started before snapshots existed are pinned to a snapshot of the old content first; existing snapshots are never changed. The step
is safe to repeat if the start is interrupted. Course decks that still wait for `--pins-from-git` (see 3b) are counted as
current-deck rows: run the pin import **before** this upgrade, or check the unlock point of those courses afterwards.

### 3b. Import the decks

First deploy: **migrate, then import.** The migrations run when the service starts (above). Get a checkout of the
deck repo on a machine that can reach the database (on the Uberspace: `git clone` it with any key you like, e.g.
into `~/slidebuddy-decks`; SlideBuddy itself never uses the key), then:

```bash
cd ~/slidebuddy/backend
node --env-file=.env dist/scripts/import_decks.js ~/slidebuddy-decks --themes resources/slidebuddy-themes --dry-run
node --env-file=.env dist/scripts/import_decks.js ~/slidebuddy-decks --themes resources/slidebuddy-themes
```

New decks need an owner: `--owner <email>` (a registered teacher), default `OWNERSHIP_ADMIN_EMAIL`. Re-imports keep the
existing owner and editors.

(In a development checkout: `npm run decks:import -- <dir> …` in `backend/`.) `<dir>` and `--themes` can be left
out when `DECKS_DIR` / `DECKS_THEMES_DIR` are set in `.env`.

| Option | Meaning |
|---|---|
| `<dir>` | root of the deck repo checkout (default `DECKS_DIR`) |
| `--themes <dir>` | theme CSS folder, relative to `<dir>` (default `DECKS_THEMES_DIR`, else `themes`) |
| `--dry-run` | report what would happen, write nothing (needs an already migrated database) |
| `--force` | also overwrite decks that were edited in the app since their last import (see below) |
| `--pins-from-git` | convert the commit pins of archived years into snapshots (see below) |
| `--owner <email>` | registered teacher who owns the new decks (default `OWNERSHIP_ADMIN_EMAIL`); without one, new decks are errors |

The tool lists every deck and theme that is `new`, `updated`, `skipped` or an `error`, and prints a summary table
(new / updated / unchanged / skipped / errors). It exits with a non-zero status if anything failed (invalid or
duplicate slug, or a deck whose exercise blocks do not render: such a deck is stored anyway but keeps serving its
last good version). It **never deletes** decks.

**One exercise per slide.** The import splits a slide with several exercise blocks into one slide per exercise before it compares
and stores a deck (the report says how many slides were split), so a repository that still has several blocks per slide imports
cleanly and a second import of the same folder reports `unchanged`. New content must have one block per slide
(`validate.mjs` checks this); pins from git are stored as they were.

**Re-importing after editing in git:** commit and pull the changes in the checkout and run the import again. Only
decks whose content changed are updated (a new revision, shown as "imported" in the app). A deck that was **edited
in the app** since its last import is **skipped** with a warning, so app edits are never overwritten by accident;
`--force` overwrites such decks with the git version. A deck deleted in the app is skipped the same way (`--force`
restores it). Once teachers edit in the app, the database is the source of truth and re-imports are the exception.

**Upgrading an installation that used git sync:** courses of years that were already archived still hold a git
commit as their pin. After the first import run once more, with the checkout containing those commits:

```bash
node --env-file=.env dist/scripts/import_decks.js ~/slidebuddy-decks --themes resources/slidebuddy-themes --pins-from-git
```

For every pinned deck it reads `deck.md` and the images at that commit (`git show`; fetch the commit into the
checkout first) and stores them as a snapshot the course is then pinned to. Pins whose commit or deck cannot be
found are reported as errors; the run can be repeated.

**Archiving and deletion:** once a school year's end date has passed, its courses become read-only and the
decks assigned to them are pinned to a snapshot of the deck at that moment, so later edits do not
change old courses. An archived year can be deleted in the teacher app (Courses → "Delete year…"); that removes
all course data of the year (codes, assignments, participation, answers, sign-ins no longer needed). The roster
files are not touched: remove the folder yourself afterwards.

**Backing up the decks:** the database (`mysqldump`, step 0) is the real backup. As a second, human-readable safety
net, **Alle herunterladen (.zip)** (Download all) on the teacher app's deck list (Foliensätze) downloads every
non-deleted deck as `<folder>/<slug>/deck.md` with its images, plus the themes as `themes/<name>.css`
(`GET /api/teacher/decks/download-all.zip`, teacher login required). That is the layout the import tool reads: unpack
the zip into a git checkout, commit it, and `decks:import` brings it back (a `slug:` line is added to the front matter
of a deck where the folder path would otherwise give another slug, so course assignments survive). A single deck is
available as `.md` or `.zip` from its row menu and the editor's top bar. Download all regularly (for example before
upgrades) and keep the zip with your other backups; deleted decks and old snapshots are not included.

Route `/api` to the backend:

```bash
uberspace web backend set /api --http --port 3000
uberspace web backend list               # /api → port 3000, OK
curl https://<domain>/api/health         # {"status":"ok","db":"ok",…}
```

Create your teacher account:

```bash
cd ~/slidebuddy/backend
node --env-file=.env dist/scripts/add_teacher.js you@school.example "Your Name"
```

### Deck ownership

Every deck has an owner. `OWNERSHIP_ADMIN_EMAIL` (the email of an existing teacher) is needed once, when you upgrade an
installation that already has decks without a creator (imported ones): the upgrade migration makes that teacher their
owner and stops with an error naming the variable if it is unset or unknown. It is also the default owner of new decks
created by `decks:import`; override it per run with `--owner <email>`.

### Sign-in methods (optional)

Out of the box teachers sign in with an e-mail link and only teachers added with `add_teacher` can get in. Other
methods (OIDC, SAML, LDAP) are providers enabled in `.env`; how to add one and the security checklist are in
`docs/auth-providers.md`.

```bash
# Enabled sign-in providers (default: email)
AUTH_PROVIDERS=email
# Per provider (<ID> = upper-case id): existing-only (default) or auto-create, which needs allowed e-mail domains
#AUTH_ENTRA_POLICY=auto-create
#AUTH_ENTRA_ALLOWED_EMAIL_DOMAINS=school.example
# Only when the API is on another origin than PUBLIC_TEACHER_URL; the redirect URI to register at an identity
# provider is <that origin>/api/teacher/auth/<id>/callback
#PUBLIC_API_URL=
```

Restart the backend after changing them; a typo in `AUTH_PROVIDERS` or the policy stops it at startup.

### Agent tokens (optional)

A teacher's Claude Code can create and edit decks through the `slidebuddy` CLI with an agent token
(docs/spec-agent-access.md). Deploy the version with the deck history (migration 0011, "Verlauf") **before** creating the first
token, so everything an agent replaces can be restored.

```bash
cd ~/slidebuddy/backend
node --env-file=.env dist/scripts/agent_token.js create you@school.example "Laptop" --days 180   # 1 to 365; prints the token once
node --env-file=.env dist/scripts/agent_token.js list                                           # id, teacher, name, created, expires, last used, revoked
node --env-file=.env dist/scripts/agent_token.js revoke 3                                       # takes effect on the next request
```

Only the hash is stored, so a lost token cannot be shown again: revoke it and create a new one.

## 4. Teacher app

From your machine (with `DEPLOY_STUDENT_URL` set, see "Deploying with the scripts"):

```bash
scripts/deploy-teacher.sh
```

It builds with `VITE_STUDENT_URL` (`VITE_API_URL` is not needed: the teacher app calls `/api` on its own domain)
and publishes into the document root of `<domain>`: `/var/www/virtual/<user>/<domain>/` for an own domain,
otherwise `~/html`. Afterwards `ls -a` there shows `index.html`, `_app/`, `.htaccess`.

`build/.htaccess` (from `teacher/static/.htaccess`) sends unknown paths to `index.html`, so reloading
`/decks` or `/presentations/3/present` works. It also sets the two headers below.

Open `https://<domain>`, request a sign-in link, click it in the mail → "Decks" lists your decks.

### Security headers

- **API.** Every response of the backend carries `X-Content-Type-Options: nosniff` and `Referrer-Policy: no-referrer`
  (errors and preflights too); uploaded images additionally get `Content-Security-Policy: sandbox` for SVG. Nothing to configure.
- **Content-Security-Policy of both apps** is a `<meta http-equiv>` tag that SvelteKit writes into every HTML file at build
  time (`kit.csp` in `teacher/vite.config.ts` and `student/vite.config.ts`, hash mode: the inline start script gets its hash;
  `404.html` of the student app has it too). The API origin in `connect-src`/`img-src` is the origin of `VITE_API_URL` of
  that build (nothing is added for the default `/api`). The result for the teacher app:

  ```
  default-src 'self'; frame-src 'none'; connect-src 'self'; font-src 'self' data: https://fonts.gstatic.com;
  img-src 'self' data: blob: https:; media-src 'self' blob: https:; object-src 'none';
  script-src 'self' 'sha256-<hash of the inline start script>'; style-src 'self' 'unsafe-inline' https://fonts.googleapis.com;
  base-uri 'none'; form-action 'self'
  ```

  and for the student app on GitHub Pages `connect-src 'self' https://<domain>` and `img-src … https://<domain>`/`media-src …` in
  addition. `'unsafe-inline'` for styles is needed because slides arrive as HTML with `style` attributes and the app adds the
  deck CSS as a `<style>`; scripts never get it. `https:` for images lets a deck show a picture from any https host, and the
  Google Fonts entries are for the Spengergasse theme (`@import url(https://fonts.googleapis.com/...)`). A theme that loads
  something else needs its host added there. To check a deployed site in a browser: open the console, there must be no
  "Refused to ..." line while you click through the app.
- **`frame-ancestors`** cannot be set by a `<meta>` tag, so the teacher app gets it as a header: `teacher/static/.htaccess`
  sets `Content-Security-Policy: frame-ancestors 'none'` and `X-Frame-Options: DENY` (Apache `mod_headers`, which Uberspace
  has; it is part of the normal teacher deploy). Check: `curl -sI https://<domain>/ | grep -i -E 'frame|content-security'`.
  If you prefer Uberspace's own mechanism, `uberspace web header set / X-Frame-Options DENY` should do the same for the
  whole web root, but that command is from memory: **verify it against the Uberspace 7 manual** (`uberspace web header
  --help`) before relying on it, and do not set the header twice. GitHub Pages (student app) cannot send headers, so the
  student app can be framed; it holds no secrets beyond a student's own session, which is why only the teacher app is covered.

## 5. Student app and manual on GitHub Pages

The repository is public (licence: PolyForm Noncommercial 1.0.0, see [`LICENSE`](../LICENSE)). On every push to `main`
that touches `student/`, `.github/workflows/pages.yml` builds the student app and the teacher manual
(`student/manual/`) and deploys both to GitHub Pages. The app contains no secrets; slides and their solutions stay
in the database and the private deck repo. The API contract between app and backend is in
[`api-contract.md`](api-contract.md).

One-time setup:

1. Repo -> Settings -> Secrets and variables -> Actions -> **Variables**:
   `VITE_API_URL` = `https://<domain>/api` (required);
   `PAGES_BASE_PATH` (optional): default is `/<repo>` (project site `https://<owner>.github.io/<repo>/`); set `none`
   for a custom domain / root site, or a path like `/app`.
2. Repo -> Settings -> **Pages** -> Source: **GitHub Actions**.
3. Repo -> Actions -> "Student app to GitHub Pages" -> **Run workflow** (first run; later pushes to `main` that
   touch `student/` do it automatically).
4. Open `https://<owner>.github.io/<repo>/` -> code entry page. The teacher manual is at
   `https://<owner>.github.io/<repo>/handbuch/`.
5. The backend `.env` must match the Pages URL: `PUBLIC_STUDENT_URL` (full URL incl. path) and `ALLOWED_ORIGINS`
   (origin only); restart the service after a change. The teacher app is built with the same URL as
   `VITE_STUDENT_URL` (rebuild and deploy it after a change).

If you rename the repository, the path changes (default `PAGES_BASE_PATH` is the repo name): update the URLs of
step 5.

## 6. Smoke test (10 minutes, before the first lesson)

1. Teacher: sign in → Decks (imported in step 3b) → **Present** on the pilot deck.
2. "Open presenter view" → title slide shows QR + code.
3. Phone (school Wi-Fi, not your laptop): scan the QR → name → you see slide 1.
4. Press → a few times: the phone unlocks only the slides *before* the projector slide; on the last slide that slide unlocks too.
5. On the exercise slide: **Start exercise** → the phone jumps there → answer → **Close & show results** →
   **Reveal answers**.
6. **End presentation** → "Up to the current slide" → copy the review code → open
   `https://<owner>.github.io/slidebuddy/?code=…` → review mode, **Save as PDF** works.
7. Review codes → **Revoke** → the link stops working.
8. Client address (rate limits are keyed by it). The backend uses the right-most `X-Forwarded-For` entry that is not
   a trusted proxy; everything left of it is ignored because clients can forge it. From a machine outside the
   server, send 301 wrong codes, each with a different forged header:
   `for i in $(seq 1 301); do curl -s -o /dev/null -w '%{http_code}\n' -X POST https://<domain>/api/student/lookup -H 'Content-Type: application/json' -H "X-Forwarded-For: 1.2.$((i/256)).$((i%256))" -d '{"code":"ZZZZZZ"}'; done | sort | uniq -c`
   Expected: 300 × `404`, then `429`. If the forged values dodge the limit (301 × `404`), the proxy hop is not
   recognised as trusted: add its address (the right-most entry the backend sees) to `TRUSTED_PROXIES` and restart.
   If the 429 arrives much earlier than request 301, the proxy sends no usable `X-Forwarded-For` and all clients share
   the key `unknown`. The counter resets after 10 minutes (or restart the service).

## 7. Updating

```bash
scripts/deploy-backend.sh
scripts/deploy-teacher.sh
```

The student app and the manual are deployed by GitHub Actions when you push to `main` (step 5).

Do not deploy during a running presentation. The update adds a secret to every running presentation, which changes
the exercise ids, the line order of Parsons exercises and the deck version students see: students with the page open
would answer with ids the server no longer knows (400) until they reload.

**Before deploying the version with the HTML allowlist** (docs/spec-security-hardening.md §6), list what it would drop or
change in the decks and snapshots you already have. The command is read-only, runs no migrations and only reads columns that
exist since migration 0008, so it works against the old schema, with the old or the new code:

```bash
cd ~/slidebuddy/backend
node --env-file=.env dist/scripts/check_deck_html.js          # development: npm run decks:check-html
```

It prints, per deck (and per snapshot that a presentation or a course still points at), slide number and every element or
attribute that is dropped or changed, for example `slide 3: attribute <a target> dropped or changed: "_blank"`. It always exits
0 (1 only when the database cannot be read); a deck that does not render for another reason is listed as such. Decks written
with `<div class="highlight-box">`, columns, images, tables, text elements and plain inline SVG lose nothing. What is
dropped is shown as text (an element) or simply missing (an attribute), never an error. Fix the decks that matter in the editor
or through the CLI, or accept the loss; there is nothing to migrate.

New or changed slides edited in git: pull the checkout and run the import again (step 3b; no restart needed). A deck
with an invalid exercise block shows its error in the deck list and keeps its last good version.

## Troubleshooting

| Symptom | Check |
|---|---|
| `uberspace web backend list` shows an error | `supervisorctl status slidebuddy`, `supervisorctl tail slidebuddy stderr` — usually a wrong `DATABASE_URL` |
| Students: "Failed to fetch" / CORS error in the browser console | `ALLOWED_ORIGINS` must contain exactly `https://<owner>.github.io` (no path, no trailing slash); restart the service |
| No courses / "Roster folder does not exist" | `ROSTER_DIR` must be an absolute path readable by the service user; restart after changing `.env` |
| Teacher sees no courses | their email must be in the file's `teachers` and in the `teachers` table (`add_teacher`) |
| Student gets no mail | email must be on the course's student list and not revoked; check spam folder and the backend log |
| Student got no mail although on the roster | the backend log has one line per request: `student sign-in: no mail (not on roster \| revoked \| year deleted \| course unknown) course=… email=…` tells why; `mail sent` means it left the server (check spam) |
| No sign-in mail | backend log; without `SMTP_HOST` the link is only printed to the log |
| Import: a deck is `skipped` | it was edited in the app since the last import; `--force` overwrites it with the git version |
| Import finds no themes | the theme folder is not `themes/`: pass `--themes resources/slidebuddy-themes` or set `DECKS_THEMES_DIR` |
| Deck missing in the list | run the import (`--dry-run` shows what it finds): the file must be named `deck.md` and not sit below a hidden folder or `node_modules`; a front-matter `slug:` may only use `a-z 0-9 -`; a duplicate slug is reported as an error instead |
| Reload of `/decks` gives 404 | `.htaccess` missing in `~/html` (rsync of `build/` incl. dotfiles) |
| QR link opens a blank page | Pages built with the wrong base path / `VITE_API_URL` — check the repository variables and the Pages workflow run |
| Images on slides missing | relative paths in `deck.md` (`![](images/x.png)`), file inside the deck's folder (or below it); allowed: png jpg jpeg gif svg webp |
