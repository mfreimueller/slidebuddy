# Deployment

SlideBuddy has three parts:

| Part | What | Where |
|---|---|---|
| `backend/` | Node API (Hono) + MariaDB, serves slides only as far as they are unlocked | Uberspace, under `https://<domain>/api` |
| `teacher/` | Teacher app (static files) | Uberspace, `https://<domain>/` |
| `student/` | Student app (static files) | GitHub Pages, `https://<owner>.github.io/slidebuddy/` |
| deck repo | Your private repo with `themes/` and `decks/<slug>/deck.md` | cloned on Uberspace, pulled by "Sync now" |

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

## 2. Deck repository (private) with a read-only deploy key

On your machine, create the private repo `<decks-repo>` with this layout (you can start by copying
`backend/fixtures/decks/` from this repo — it contains the Spengergasse theme and the pilot deck):

```
themes/spengergasse.css         # starts with /* @theme spengergasse */
decks/06-tdd-first/deck.md      # front matter: marp: true, theme: spengergasse, title: …
decks/06-tdd-first/meme.jpg
```

Check your exercise blocks before pushing:
`node .claude/skills/create-deck-exercises/validate.mjs decks/06-tdd-first/deck.md`

On the Uberspace:

```bash
ssh-keygen -t ed25519 -f ~/.ssh/slidebuddy_decks -N "" -C "slidebuddy decks (read-only)"
cat ~/.ssh/slidebuddy_decks.pub
```

GitHub → `<decks-repo>` → Settings → Deploy keys → **Add deploy key**, paste the public key,
**leave "Allow write access" unchecked**.

```bash
export GIT_SSH_COMMAND="ssh -i $HOME/.ssh/slidebuddy_decks -o IdentitiesOnly=yes -o StrictHostKeyChecking=accept-new"
git clone git@github.com:<decks-repo>.git ~/slidebuddy-decks
unset GIT_SSH_COMMAND
ls ~/slidebuddy-decks/decks
```

`DECKS_DIR` must point at the **root** of this checkout (SlideBuddy only uses git when `DECKS_DIR` itself is
the repository root; otherwise it falls back to content hashes and "Sync now" does nothing).

## 3. Backend

```bash
# App code. If the slidebuddy repo is private, add a second deploy key for it the same way as above.
git clone https://github.com/<owner>/slidebuddy.git ~/slidebuddy
cd ~/slidebuddy/backend
npm ci
npm run build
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
# Course files (see "Roster folder" below); empty = courses disabled, only ad-hoc presentations
ROSTER_DIR=/home/<user>/slidebuddy-roster
# Sign-in mails (Uberspace mail account from step 1)
SMTP_HOST=<server>
SMTP_PORT=587
SMTP_USER=slidebuddy@<user>.uber.space
SMTP_PASS=<mail-password>
SMTP_FROM="SlideBuddy <slidebuddy@<user>.uber.space>"
# Deck repository (absolute path) and the key used by "Sync now"
DECKS_DIR=/home/<user>/slidebuddy-decks
DECKS_GIT_SSH_COMMAND="ssh -i /home/<user>/.ssh/slidebuddy_decks -o IdentitiesOnly=yes"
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
rsync -av --chmod=D700,F600 roster/ <user>@<server>:slidebuddy-roster/
# or: scp roster/2026-27/pos-3ehif.json <user>@<server>:slidebuddy-roster/2026-27/
# check afterwards: ls -lR ~/slidebuddy-roster   (files must be -rw-------)
```

Changes are picked up when you click **Reload roster** on the Courses page, or automatically on the next load
of the courses page (the backend compares file modification times). No restart needed. A broken file shows an
error with its file name and keeps its last good version.

Teacher emails in the files must match the teacher login: every teacher listed in a file also needs an account
(`npm run teacher:add`, or `node --env-file=.env dist/scripts/add_teacher.js …` as below), otherwise they cannot
sign in to see the course.

**Mail check (do this before the first lesson):** students receive their sign-in link and PIN at their school
address, and school mail systems may filter the Uberspace sender as spam. Create a test course whose only student
is your own address, enter its course code in the student app and check that the mail arrives (and not in the
spam folder). If it does not, ask the school IT to allow the sender.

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
supervisorctl update
supervisorctl status slidebuddy          # RUNNING
supervisorctl tail slidebuddy            # "slidebuddy-backend listening on :3000"
```

Database migrations run automatically at every start.

**Archiving and deletion:** once a school year's end date has passed, its courses become read-only and the
decks assigned to them are pinned to the commit they had at that moment, so later edits in the deck repo do not
change old courses. Pinning needs `DECKS_DIR` to be a git checkout (see step 2); otherwise nothing is pinned and
a warning is logged. An archived year can be deleted in the teacher app (Courses → "Delete year…"); that removes
all course data of the year (codes, assignments, participation, answers, sign-ins no longer needed). The roster
files are not touched: remove the folder yourself afterwards.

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

## 4. Teacher app

```bash
cd ~/slidebuddy/teacher
npm ci
VITE_STUDENT_URL=https://<owner>.github.io/slidebuddy npm run build
# VITE_API_URL is not needed: the teacher app calls /api on its own domain.

# Publish (html/ is the DocumentRoot of <domain>; with an own domain use
# /var/www/virtual/<user>/<domain>/ instead if you set it up that way)
rsync -a --delete build/ ~/html/
ls -a ~/html                              # index.html, _app/, .htaccess
```

`build/.htaccess` (from `teacher/static/.htaccess`) sends unknown paths to `index.html`, so reloading
`/decks` or `/presentations/3/present` works.

Open `https://<domain>`, request a sign-in link, click it in the mail → "Decks" lists your decks.

## 5. Student app on GitHub Pages

The workflow `.github/workflows/student-pages.yml` builds and publishes the student app on every push to `main`
that touches `student/`.

1. GitHub → `<owner>/slidebuddy` → Settings → **Pages** → Source: **GitHub Actions**.
   (Pages for a private repository needs a paid GitHub plan; the student app contains no secrets, so a
   public app repo is fine — your slides live in the separate private deck repo.)
2. Settings → Secrets and variables → Actions → **Variables** → New repository variable
   `SLIDEBUDDY_API_URL` = `https://<domain>/api`.
3. Push `main` (or Actions → "Student app → GitHub Pages" → Run workflow).
4. Open `https://<owner>.github.io/slidebuddy/` → code entry page.

If you rename the repository, the path changes (`BASE_PATH` is the repo name) — rebuild the teacher app with
the new `VITE_STUDENT_URL` and update `ALLOWED_ORIGINS` only if the origin changes.

## 6. Smoke test (10 minutes, before the first lesson)

1. Teacher: sign in → Decks → **Sync now** (shows the commit) → **Present** on the pilot deck.
2. "Open presenter view" → title slide shows QR + code.
3. Phone (school Wi-Fi, not your laptop): scan the QR → name → you see slide 1.
4. Press → a few times: the phone unlocks only the slides *before* the projector slide.
5. On the exercise slide: **Start exercise** → the phone jumps there → answer → **Close & show results** →
   **Reveal answers**.
6. **End presentation** → "Up to the current slide" → copy the review code → open
   `https://<owner>.github.io/slidebuddy/?code=…` → review mode, **Save as PDF** works.
7. Review codes → **Revoke** → the link stops working.

## 7. Updating

```bash
ssh <user>@<server>
cd ~/slidebuddy && git pull --ff-only
cd backend && npm ci && npm run build && supervisorctl restart slidebuddy
cd ../teacher && npm ci && VITE_STUDENT_URL=https://<owner>.github.io/slidebuddy npm run build && rsync -a --delete build/ ~/html/
```

The student app updates itself via GitHub Actions when you push.

New or changed slides: push to `<decks-repo>`, then **Sync now** in the teacher app (no restart needed). A deck
with an invalid exercise block shows its error in the deck list and keeps its last good version.

## Troubleshooting

| Symptom | Check |
|---|---|
| `uberspace web backend list` shows an error | `supervisorctl status slidebuddy`, `supervisorctl tail slidebuddy stderr` — usually a wrong `DATABASE_URL` |
| Students: "Failed to fetch" / CORS error in the browser console | `ALLOWED_ORIGINS` must contain exactly `https://<owner>.github.io` (no path, no trailing slash); restart the service |
| No courses / "Roster folder does not exist" | `ROSTER_DIR` must be an absolute path readable by the service user; restart after changing `.env` |
| Teacher sees no courses | their email must be in the file's `teachers` and in the `teachers` table (`add_teacher`) |
| Student gets no mail | email must be on the course's student list and not revoked; check spam folder and the backend log |
| No sign-in mail | backend log; without `SMTP_HOST` the link is only printed to the log |
| "Sync now" → `SYNC_FAILED` | run `GIT_SSH_COMMAND="ssh -i ~/.ssh/slidebuddy_decks -o IdentitiesOnly=yes" git -C ~/slidebuddy-decks pull --ff-only` by hand; deploy key added to the right repo? |
| Deck missing in the list | folder must be `decks/<slug>/deck.md` with a lowercase slug (`a-z 0-9 -`) |
| Reload of `/decks` gives 404 | `.htaccess` missing in `~/html` (rsync of `build/` incl. dotfiles) |
| QR link opens a blank page | Pages built with the wrong `BASE_PATH` / `SLIDEBUDDY_API_URL` — check the workflow run |
| Images on slides missing | relative paths in `deck.md` (`![](images/x.png)`), file inside `decks/<slug>/`; allowed: png jpg jpeg gif svg webp |
