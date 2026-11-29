# Spec: German UI with a language switch

Status: requested by the teacher on 2026-11-29. Source of truth for UI language handling.

## 1. Goal

Both apps (student, teacher, including the projector view) are shown in **German by default**,
with a switch to **English**. Deck content (slides, exercises) is never translated; it is shown as
written.

## 2. Mechanism (both apps, same shape)

- No new dependency. Per app `src/lib/i18n/`:
  - `de.ts`: the German messages, the source of truth for the keys:
    `export const de = { common: { save: 'Speichern', … }, exercise: { … }, … }`.
    Messages with parameters or plurals are functions:
    `answers: (n: number) => (n === 1 ? '1 Antwort' : `${n} Antworten`)`.
  - `en.ts`: `export const en: Messages = { … }` with `type Messages = typeof de` (widened so
    strings are `string` and functions keep their parameter types). A missing or extra key is
    a type error, checked by `npm run check`.
  - `index.svelte.ts`: `locale` as a `$state` (`'de' | 'en'`), `setLocale(l)`, and `t` (the
    current messages object, reactive) — usage in components: `{t.common.save}`,
    `{t.results.answers(n)}`. Switching updates the UI immediately without a reload.
  - Initial locale: `localStorage['slidebuddy.locale']` if `'de'` or `'en'` (wrapped in
    try/catch), otherwise `'de'` (not the browser language). `setLocale` stores it and sets
    `document.documentElement.lang`. `app.html` gets `lang="de"`.
  - `formatDate`, `formatTime`, `formatDateTime` helpers using `Intl` with `de-AT` / `en-GB`
    (replace bare `toLocaleString()` / `toLocaleDateString()` calls).
- **Language switch** ("DE | EN" segmented control, accessible: `role="group"`, `aria-pressed`,
  label "Sprache" / "Language"):
  - Student app: on the start page and in the app header/menu of signed-in pages.
  - Teacher app: in the app layout header (next to the teacher name) and on the login page. The
    projector window follows the same stored setting (it reads `localStorage` on load; a change in
    the control window applies to the projector after it reloads or via the `storage` event —
    listen to `storage` so both windows stay in sync).
- **Every** user-visible string moves into the dictionaries: labels, buttons, headings, empty
  states, placeholders, `aria-label`/`title`/`alt` texts, toasts, dialog texts, error fallbacks,
  page `<title>`s, type labels, status texts, relative times ("vor 2 Min."). Identifiers, CSS
  classes, test ids and API values stay as they are.

## 3. Backend error messages

- The apps show errors through one helper per app, `errorText(err)`: if the error is an
  `ApiError` with a `code` that has an entry in `t.errors` (keyed by code, e.g. `NOT_LIVE`,
  `ALREADY_TAKEN`, `VALIDATION`, `NOTHING_TO_REVEAL`, …), show that; otherwise the
  server's message (English) as a fallback. Collect the codes from `backend/src` (`AppError(…,
  'CODE', …)`) and translate every code a user can actually hit in that app.
- Replace the scattered `err instanceof Error ? err.message : 'Something went wrong.'` patterns
  with `errorText(err)`.
- The backend API stays English (codes are the contract); no `Accept-Language` handling.

## 4. Emails (backend)

- Sign-in emails (teacher magic link, student link/PIN) become **German first, then an English
  version** below a separator, in both the text and the HTML part. Subject German
  (e.g. "Anmeldung bei SlideBuddy"). Keep the links/PIN identical in both parts. Update the tests
  that assert on the mail text.

## 5. Glossary (use consistently)

| English | Deutsch |
|---|---|
| Deck | Foliensatz |
| Slide | Folie |
| Presentation | Präsentation |
| Present / Start presenting | Präsentieren |
| Exercise | Übung |
| Exercise slide | Übungsfolie |
| Results | Ergebnisse |
| Reveal answers to students | Lösungen für Schüler:innen freigeben |
| Submit | Abgeben |
| Submitted | Abgegeben |
| Unsaved changes | Nicht gespeichert |
| Closed | Geschlossen |
| Course | Kurs |
| Participation | Teilnahme |
| Student(s) | Schüler:in / Schüler:innen |
| Teacher | Lehrkraft |
| Review | Nachlesen |
| Sign in / Sign out | Anmelden / Abmelden |
| Live code | Live-Code |
| Multiple choice / Text answer / Parsons puzzle | Multiple Choice / Textantwort / Parsons-Puzzle |
| Open question / Discussion | Offene Frage / Diskussion |
| Done | Erledigt |
| School year | Schuljahr |
| Projector | Beamer |
| Control panel | Steuerung |
| Lesson | Stunde |
| Roster | Kursliste |
| Review code | Nachlese-Code |

Tone: informal "du" towards students, neutral/"Sie"-free imperative or "du" towards the teacher
as well (the teacher is the user; keep it short and friendly, e.g. "Speichern", "Kurs auswählen").
Gender-inclusive with the colon ("Schüler:innen").

## 6. Acceptance criteria

1. A fresh browser shows both apps (incl. projector) in German; after switching to English
   every screen is English, and the choice survives a reload.
2. No hard-coded user-visible English string remains in `student/src` and `teacher/src` outside
   `i18n/en.ts` (reviewer greps for common words; test files excepted).
3. `de` and `en` have identical keys (type-checked); `npm run check`, `npm test`, `npm run build`
   pass in both apps; backend `npm test` and `npm run lint` pass.
4. Errors with known codes appear in the selected language.
5. Dates and times are formatted per locale.
6. Sign-in emails are German with an English part.
