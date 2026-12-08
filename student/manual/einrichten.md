# Einrichten und betreiben

Dieses Kapitel ist für die Person, die SlideBuddy für die Schule betreibt. Es gibt einen Überblick. Die genauen Befehle stehen in [docs/deployment.md](https://github.com/mfreimueller/slidebuddy/blob/main/docs/deployment.md) und werden hier nicht wiederholt.

## Was Sie brauchen

| Teil | Technik | Wo es läuft |
|---|---|---|
| Server (`backend/`) | Node.js 22 mit Hono | ein Webhosting mit Node, beschrieben für Uberspace, unter `https://<domain>/api` |
| Datenbank | MariaDB oder MySQL | beim Server |
| Lehrer-Web (`teacher/`) | statische Webseite (SvelteKit) | auf derselben Domain, `https://<domain>/` |
| Schüler-App (`student/`) | statische Webseite (SvelteKit) | GitHub Pages, `https://<owner>.github.io/<repository>/` |
| Handbuch (`student/manual/`) | VitePress | dieselbe GitHub-Pages-Seite, unter `/handbuch/` |
| E-Mail (SMTP) | ein Postfach | verschickt die Anmelde-Links an Lehrkräfte und Schüler:innen |
| Kurslisten | JSON-Dateien | auf dem Server, außerhalb des Webverzeichnisses |

Domain, Absenderadresse und Server sind Einstellungen und nirgends fest eingetragen.

## Schritte im Überblick

1. **Server einrichten:** Node, Domain, Datenbank, Postfach und die Datei `.env` mit den Einstellungen, dann den Dienst registrieren. Ohne SMTP-Einstellungen schreibt der Server die Anmelde-Links nur in sein Protokoll. Das ist nur zum Entwickeln gedacht.
2. **Server und Lehrer-Web hochladen** mit den Skripten in `scripts/`. Die SSH-Adresse steht in `.deploy.env`, nie im Repository.
3. **Foliensätze importieren:** Die ersten Foliensätze kommen aus einem privaten Repository mit Marp-Dateien (`decks:import`). Danach ist die Datenbank maßgeblich, und die Lehrkräfte arbeiten im Editor.
4. **Schüler-App und Handbuch veröffentlichen**, siehe unten.
5. **Kurslisten hochladen** und **Lehrkräfte-Konten anlegen**, siehe unten.
6. **Probelauf:** [docs/deployment.md, „Smoke test“](https://github.com/mfreimueller/slidebuddy/blob/main/docs/deployment.md#6-smoke-test-10-minutes-before-the-first-lesson), dauert etwa zehn Minuten.

## Schüler-App und Handbuch auf GitHub Pages

Der Arbeitsablauf `.github/workflows/pages.yml` baut bei jeder Änderung an `student/` auf `main` die Schüler-App und dieses Handbuch und veröffentlicht beides auf GitHub Pages:

- Schüler-App: `https://<owner>.github.io/<repository>/`
- Handbuch: `https://<owner>.github.io/<repository>/handbuch/`

Einmalig einzurichten sind unter „Settings“ → „Pages“ die Quelle „GitHub Actions“ und unter „Settings“ → „Secrets and variables“ → „Actions“ → „Variables“ die Variable `VITE_API_URL` = `https://<domain>/api`, siehe [docs/deployment.md, Abschnitt 5](https://github.com/mfreimueller/slidebuddy/blob/main/docs/deployment.md#5-student-app-and-manual-on-github-pages).

::: warning CORS
Damit die Schüler-App den Server erreicht, muss `ALLOWED_ORIGINS` in der `.env` des Servers genau `https://<owner>.github.io` enthalten, ohne Pfad und ohne Schrägstrich am Ende.
:::

## Kurse und Schüler:innen

SlideBuddy liest Kurse aus JSON-Dateien, eine Datei pro Kurs (Fach × Klasse × Schuljahr), in dem Ordner, den `ROSTER_DIR` angibt. Ohne `ROSTER_DIR` gibt es keine Kurse, nur spontane Präsentationen.

```json
{
  "id": "7d9a3c52-1f4e-4b8a-9c3d-2e6f8a1b5c47",
  "schoolYear": { "id": "2026/27", "startsOn": "2026-09-07", "endsOn": "2027-07-02" },
  "class": "1AHIF",
  "subject": "Programmieren 1xHIF",
  "name": "Programmieren 1AHIF",
  "teachers": ["lehrkraft@schule.example"],
  "students": [
    { "email": "anna.huber@schule.example", "name": "Anna Huber", "lastName": "Huber" }
  ]
}
```

- Die `id` ist eine UUID und darf sich nie ändern, solange der Kurs verwendet wird.
- Eine Lehrkraft sieht einen Kurs nur, wenn ihre Adresse unter `teachers` steht **und** sie ein Konto hat.
- Geänderte Dateien liest SlideBuddy beim nächsten Laden der Kursseite von selbst ein. Ein Neustart ist nicht nötig.
- Die Dateien enthalten personenbezogene Daten: nur für Ihren Benutzer lesbar, nicht im Webverzeichnis, nie in git.

Die Felder im Detail stehen in [docs/roster.md](https://github.com/mfreimueller/slidebuddy/blob/main/docs/roster.md).

## Lehrkräfte-Konten anlegen {#lehrkrafte-konten-anlegen}

Es gibt keine Registrierung. Konten legen Sie auf dem Server an:

```bash
cd ~/slidebuddy/backend
node --env-file=.env dist/scripts/add_teacher.js kollegin@schule.example "Vorname Nachname"
```

Danach kann sich die Person mit dieser Adresse [anmelden](/anmelden). Geben Sie ihr die Adressen von Lehrer-Web, Schüler-App und diesem Handbuch.

Wer mit Claude Code und dem Kommandozeilenwerkzeug `slidebuddy` arbeiten will, braucht zusätzlich einen Agent-Token (`agent_token.js create`, siehe [docs/deployment.md, „Agent tokens“](https://github.com/mfreimueller/slidebuddy/blob/main/docs/deployment.md#agent-tokens-optional)).

## Daten und Datenschutz

- Von Schüler:innen speichert SlideBuddy die Anmeldungen, die Anwesenheit und die Antworten in Kursstunden. Namen und Adressen stehen in den Kurslisten.
- Bei spontanen Präsentationen werden Namen und Antworten beim Beenden gelöscht.
- Am Ende eines Schuljahres sind dessen Kurse archiviert. Löschen Sie das Schuljahr dann im Lehrer-Web und entfernen Sie danach die Kurslisten-Dateien.
- Die Schüler-App liegt auf GitHub Pages, also bei GitHub. Die Daten selbst liegen nur auf Ihrem Server.

## Dieses Handbuch

Das Handbuch liegt im Ordner `student/manual/` und ist mit VitePress gebaut. Lokal sehen Sie es mit:

```bash
cd student/manual
npm install
npm run dev
```

Beim Bauen packt `npm run skill-zip` den Download [create-deck-exercises.zip](./create-deck-exercises.zip) aus `.claude/skills/create-deck-exercises/`.

### Screenshots neu aufnehmen

Die Bilder entstehen mit einem Skript, das Lehrer-Web und Schüler-App mit erfundenen Daten bedient. Es liegt in `scripts/manual-screenshots/` und braucht eine **eigene, leere** Datenbank, damit keine echten Daten auf die Bilder kommen:

```bash
docker compose up -d
scripts/manual-screenshots/reset-db.sh          # leert slidebuddy_manual, legt Konto und Foliensätze an
cd backend
DATABASE_URL=mysql://slidebuddy:slidebuddy@localhost:3306/slidebuddy_manual \
  ROSTER_DIR=../scripts/manual-screenshots/roster npm run dev > /tmp/sb-backend.log 2>&1 &
(cd ../teacher && npm run dev &) ; (cd ../student && npm run dev &)
cd ../scripts/manual-screenshots && npm install && node screenshots.mjs /tmp/sb-backend.log
```

Das Skript schreibt nach `student/manual/public/images/`. Vor jedem weiteren Lauf `reset-db.sh` erneut ausführen und den Server neu starten.

Das Repository ist öffentlich. Tragen Sie darum nie echte Serveradressen, Zugangsdaten oder Schülerdaten in Dateien, Issues oder Pull Requests ein.
