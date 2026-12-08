// Takes the screenshots of the teacher manual (student/manual) against a LOCAL stack with invented data
// from this folder (roster/ and decks/). Never point it at a database with real data.
//
// Setup, from the repository root (see student/manual/einrichten.md, "Screenshots neu aufnehmen"):
//   docker compose up -d
//   docker compose exec mariadb mariadb -uroot -prootpassword -e "DROP DATABASE IF EXISTS slidebuddy_manual;
//     CREATE DATABASE slidebuddy_manual; GRANT ALL ON slidebuddy_manual.* TO 'slidebuddy'@'%';"
//   cd backend
//   export DATABASE_URL=mysql://slidebuddy:slidebuddy@localhost:3306/slidebuddy_manual ROSTER_DIR=../scripts/manual-screenshots/roster
//   npm run teacher:add -- lehrkraft@schule.example "Maria Beispiel"
//   npm run decks:import -- ../scripts/manual-screenshots/decks
//   npm run dev > /tmp/sb-backend.log 2>&1      (SMTP_HOST empty: sign-in mails go to this log)
//   (cd teacher && npm run dev) ; (cd student && npm run dev)
// Usage: cd scripts/manual-screenshots && npm install && node screenshots.mjs /tmp/sb-backend.log
import { chromium } from 'playwright';
import { readFileSync, mkdirSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import path from 'node:path';

const [logFile] = process.argv.slice(2);
if (!logFile) throw new Error('Usage: node screenshots.mjs <backend.log>');
const STOP = process.env.STOP ?? '';
const TEACHER = 'http://localhost:5174';
const STUDENT = 'http://localhost:5173';
const API = 'http://localhost:3000/api';
const here = path.dirname(fileURLToPath(import.meta.url));
const out = path.join(here, '..', '..', 'student', 'manual', 'public', 'images');
mkdirSync(out, { recursive: true });

// ---------- helpers ----------
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
async function api(p, { method = 'GET', body, token } = {}) {
  const r = await fetch(`${API}${p}`, {
    method,
    headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: `Bearer ${token}` } : {}) },
    body: body === undefined ? undefined : JSON.stringify(body)
  });
  const text = await r.text();
  const data = text ? JSON.parse(text) : {};
  if (!r.ok) throw new Error(`${method} ${p} -> ${r.status} ${text}`);
  return data;
}
/** The last mail to `email` in the backend log (SMTP_HOST empty prints mails there). */
async function lastMail(email, since = 0) {
  for (let i = 0; i < 40; i++) {
    const log = readFileSync(logFile, 'utf8');
    const at = log.lastIndexOf(`--- mail to ${email} ---`);
    if (at >= since) return { text: log.slice(at, log.indexOf('\n---\n', at + 10) + 5), end: log.length };
    await sleep(250);
  }
  throw new Error(`no mail to ${email} in ${logFile}`);
}
const logLength = () => readFileSync(logFile, 'utf8').length;

/** Signs a roster student in through the API (as the mail link would) and returns the session token. */
async function studentSession(courseCode, email) {
  const since = logLength();
  await api('/student/login', { method: 'POST', body: { code: courseCode, email } });
  const { text } = await lastMail(email, since);
  const t = text.match(/signin\?t=([0-9a-f]+)/)[1];
  return (await api('/student/login/verify', { method: 'POST', body: { token: t } })).sessionToken;
}

const browser = await chromium.launch({ args: ['--lang=de-AT'] });
process.on('unhandledRejection', async (e) => {
  console.error(e);
  for (const [i, pg] of browser.contexts().flatMap((c) => c.pages()).entries()) await pg.screenshot({ path: path.join(process.env.DEBUG_DIR ?? here, `debug-${i}.png`) }).catch(() => {});
  process.exit(1);
});
const newPage = async (viewport = { width: 1440, height: 900 }) => {
  const ctx = await browser.newContext({
    viewport,
    deviceScaleFactor: 1,
    locale: 'de-AT',
    timezoneId: 'Europe/Vienna',
    colorScheme: 'light',
    permissions: ['clipboard-read', 'clipboard-write']
  });
  return ctx.newPage();
};
const shot = (page, name, opts = {}) => page.screenshot({ path: path.join(out, `${name}.png`), ...opts });
const settle = (page, ms = 500) => page.waitForTimeout(ms);
const done = async (stage) => {
  if (STOP === stage) {
    await browser.close();
    console.log(`stopped after stage ${stage}`);
    process.exit(0);
  }
};

// ---------- teacher: sign in ----------
const t = await newPage();
await t.goto(`${TEACHER}/login`);
await t.getByLabel('E-Mail-Adresse').fill('lehrkraft@schule.example');
await settle(t);
await shot(t, 'anmelden');
let since = logLength();
await t.getByRole('button', { name: 'Anmeldelink senden' }).click();
await t.waitForURL(/login\/sent/);
const verify = (await lastMail('lehrkraft@schule.example', since)).text.match(/auth\/verify\?token=(\w+)/)[1];
await t.goto(`${TEACHER}/auth/verify?token=${verify}`);
await t.waitForURL((u) => !u.pathname.startsWith('/auth'));
await settle(t, 800);
const teacherToken = await t.evaluate(() => {
  for (const k of Object.keys(localStorage)) {
    try {
      const v = JSON.parse(localStorage.getItem(k));
      if (v && typeof v.token === 'string') return v.token;
    } catch {}
  }
  return null;
});
if (!teacherToken) throw new Error('teacher token not found in localStorage');

// ---------- decks ----------
await t.goto(`${TEACHER}/decks`);
await t.getByText('Schleifen in Java').first().waitFor();
await settle(t);
await shot(t, 'foliensaetze');
await done('decks');

// ---------- courses ----------
await t.goto(`${TEACHER}/courses`);
await t.getByText('Programmieren 1AHIF').first().waitFor();
await settle(t);
await shot(t, 'kurse');
await t.getByRole('button', { name: 'Öffnen' }).first().or(t.getByRole('link', { name: 'Öffnen' }).first()).click();
await t.waitForURL(/courses\/[0-9a-f-]+/);
const courseId = t.url().match(/courses\/([0-9a-f-]+)/)[1];
const course = await api(`/courses/${courseId}`, { token: teacherToken });
const courseCode = course.code;
await t.getByRole('button', { name: 'Foliensatz hinzufügen' }).first().waitFor();
await settle(t, 800);
await shot(t, 'kurs-leer');

// assign both decks, unlock the arrays deck completely (it was "already presented")
await t.getByRole('button', { name: 'Foliensatz hinzufügen' }).first().click();
await t.getByRole('dialog').getByRole('checkbox').first().waitFor();
for (const cb of await t.getByRole('dialog').getByRole('checkbox').all()) await cb.check();
await settle(t);
await shot(t, 'kurs-foliensatz-hinzufuegen');
await t.getByRole('dialog').getByRole('button', { name: /Foliensätze hinzufügen|Foliensatz hinzufügen/ }).click();
await t.getByRole('dialog').waitFor({ state: 'hidden' });
await t.getByText('Schleifen in Java').first().waitFor();
await t.getByRole('button', { name: '„Schleifen in Java“ nach oben' }).click();
await settle(t, 600);
const unlock = t.getByRole('spinbutton', { name: /Arrays/ });
await unlock.fill('3');
await unlock.blur();
await settle(t, 800);
await shot(t, 'kurs');
await done('course');

// students tab
await t.getByRole('tab', { name: /Schüler:innen/ }).click();
await settle(t, 600);
await shot(t, 'kurs-schueler');
await t.getByRole('tab', { name: /Foliensätze/ }).click();
await done('students');

// ---------- deck editor ----------
await t.goto(`${TEACHER}/decks/schleifen-in-java/edit`);
await t.getByText('Folien', { exact: true }).first().waitFor();
await settle(t, 1500);
await shot(t, 'editor-titel');
await t.getByRole('button', { name: /Folie 2: / }).first().click();
await settle(t, 1200);
await shot(t, 'editor');
await t.getByRole('button', { name: /Folie 6: / }).first().click();
await settle(t, 1500);
await shot(t, 'editor-uebung');
await t.getByRole('button', { name: /Folie 4: / }).first().click();
await settle(t, 1200);
await t.getByRole('button', { name: /Handy der Schüler:innen/ }).first().click().catch(() => {});
await settle(t, 1000);
await shot(t, 'editor-handy');
await t.getByRole('button', { name: /Neue Folie hinzufügen/ }).first().click();
await t.getByRole('dialog').waitFor();
await settle(t);
await shot(t, 'editor-neue-folie');
await t.keyboard.press('Escape');
await t.getByRole('radio', { name: 'Markdown' }).or(t.getByRole('button', { name: 'Markdown', exact: true })).first().click();
await settle(t, 1200);
await shot(t, 'editor-markdown');
await done('editor');

// ---------- a lesson: course presentation ----------
const phone = { width: 390, height: 844 };
const st = await newPage(phone);
await st.goto(`${STUDENT}/?code=${courseCode}`);
await st.getByLabel('Schul-E-Mail').waitFor();
await st.getByLabel('Schul-E-Mail').fill('anna.huber@schule.example');
await settle(st);
await shot(st, 'schueler-email');
since = logLength();
await st.getByRole('button', { name: 'Anmelde-Link senden' }).click();
await st.getByLabel('Code aus der Mail').waitFor();
const pin = (await lastMail('anna.huber@schule.example', since)).text.match(/^\s+(\d{6})\s*$/m)[1];
await st.getByLabel('Code aus der Mail').fill(pin);
await settle(st);
await shot(st, 'schueler-pin');
await st.getByRole('button', { name: 'Anmelden', exact: true }).click();
await st.waitForURL(/courses|course/);
await settle(st, 800);
await shot(st, 'schueler-kurse');
await done('student-signin');

// teacher starts the lesson from the course page
await t.goto(`${TEACHER}/courses/${courseId}`);
const schleifenRow = t.locator('li', { hasText: 'schleifen-in-java' });
await schleifenRow.getByRole('button', { name: 'Präsentieren' }).click();
await t.waitForURL(/presentations\/\d+/);
const presId = Number(t.url().match(/presentations\/(\d+)/)[1]);

// four classmates sign in and join through the API, Anna in the browser
const classmates = ['ben.bauer', 'clara.novak', 'david.gruber', 'emma.steiner'];
const parts = [];
for (const c of classmates) {
  const session = await studentSession(courseCode, `${c}@schule.example`);
  const j = await api(`/student/courses/${courseId}/live/join`, { method: 'POST', token: session, body: {} });
  parts.push({ who: c, token: j.token, code: j.code });
}
const liveCode = parts[0].code;
await st.goto(`${STUDENT}/courses`);
await st.reload();
await st.getByText('Programmieren 1AHIF').first().click();
await st.getByRole('button', { name: 'Beitreten' }).or(st.getByRole('link', { name: 'Beitreten' })).first().click();
await st.waitForURL(/live/);
await settle(st, 1500);
await shot(st, 'schueler-live-titel');

await t.reload();
await t.getByText('Anna Huber').first().waitFor({ timeout: 15000 }).catch(() => {});
await settle(t, 1000);
await shot(t, 'steuerung');
const presenterPromise = t.context().waitForEvent('page');
await t.getByRole('button', { name: 'Präsentationsansicht öffnen' }).click();
const pv = await presenterPromise;
await pv.setViewportSize({ width: 1280, height: 720 });
await pv.waitForLoadState();
await settle(pv, 2500);
await shot(pv, 'beamer-titel');
await done('present');

// slides 2 and 3, then the first exercise (slide 4)
const nextSlide = async () => {
  await t.getByRole('button', { name: 'Nächste Folie' }).click();
  await settle(t, 700);
};
await nextSlide();
await nextSlide();
await settle(st, 1500);
await shot(st, 'schueler-live');
await nextSlide();
const exRow = (n) => t.locator('li', { hasText: `Folie ${n} ·` });
await exRow(4).getByRole('button', { name: 'Starten' }).click();
await settle(t, 800);
await st.getByText('Was gibt for').first().waitFor({ timeout: 15000 });
await settle(st, 800);
await shot(st, 'schueler-uebung');
await st.getByText('012', { exact: true }).first().click();
await st.getByRole('button', { name: 'Antworten abgeben' }).click();
await settle(st, 800);
await shot(st, 'schueler-abgegeben');

const exerciseOn = async (p, slide) => (await api(`/student/p/${p.code}/slides/${slide}`, { token: p.token })).exercises[0];
const answer = (p, slide, exerciseId, payload) =>
  api(`/student/p/${p.code}/answers`, { method: 'POST', token: p.token, body: { slide, answers: [{ exerciseId, payload }] } });
for (const [i, choice] of [1, 1, 0, 2].entries()) {
  const ex = await exerciseOn(parts[i], 4);
  await answer(parts[i], 4, ex.id, { type: 'mc', choice });
}
await settle(t, 2000);
await shot(t, 'steuerung-uebung');
await settle(pv, 1000);
await shot(pv, 'beamer-uebung');
await exRow(4).getByRole('button', { name: 'Schließen' }).click();
await settle(t, 600);
await exRow(4).getByRole('button', { name: 'Ergebnisse zeigen' }).click();
await settle(pv, 2000);
await shot(pv, 'beamer-ergebnisse');
await exRow(4).getByRole('button', { name: 'Lösungen freigeben' }).click();
await settle(st, 2000);
await shot(st, 'schueler-loesung');
await done('mc');

// Parsons puzzle (slide 7)
await exRow(7).getByRole('button', { name: 'Zur Folie' }).click();
await settle(t, 600);
await exRow(7).getByRole('button', { name: 'Starten' }).click();
await st.getByText('Bringe die Zeilen').first().waitFor({ timeout: 15000 });
await settle(st, 1000);
await shot(st, 'schueler-parsons');
await st.getByRole('button', { name: 'Diese Reihenfolge übernehmen' }).click();
await st.getByRole('button', { name: 'Antworten abgeben' }).click();
await settle(st, 600);
const parsonsOrder = ['int summe = 0;', 'for (int i = 1; i <= n; i++) {', 'summe += i;', '}', 'System.out.println(summe);'];
for (const [i, p] of parts.entries()) {
  const ex = await exerciseOn(p, 7);
  const order = (i === 2 ? [parsonsOrder[0], 'for (int i = 0; i < n; i++) {', ...parsonsOrder.slice(2)] : parsonsOrder).map(
    (code) => ex.lines.find((l) => l.code === code).id
  );
  await answer(p, 7, ex.id, { type: 'parsons', order });
}
await exRow(7).getByRole('button', { name: 'Schließen' }).click();
await settle(t, 600);
await exRow(7).getByRole('button', { name: 'Ergebnisse zeigen' }).click();
await settle(pv, 2000);
await shot(pv, 'beamer-ergebnisse-parsons');
await done('parsons');

// open question (slide 12)
await exRow(12).getByRole('button', { name: 'Zur Folie' }).click();
await settle(t, 600);
await exRow(12).getByRole('button', { name: 'Starten' }).click();
await exRow(12).getByText('Offen', { exact: true }).waitFor();
const openTexts = [
  'Wenn sich die Variable in der Bedingung nie ändert.',
  'Wenn die Bedingung immer true bleibt, z. B. while (true) ohne break.',
  'Wenn man vergisst, n zu verkleinern.',
  'Wenn die Bedingung nie falsch wird.'
];
for (const [i, p] of parts.entries()) {
  const ex = await exerciseOn(p, 12);
  await answer(p, 12, ex.id, { type: 'open', text: openTexts[i] });
}
await st.getByRole('textbox').first().waitFor({ timeout: 15000 });
await st.getByRole('textbox').first().fill('Wenn die Bedingung nie false wird.');
await settle(st);
await shot(st, 'schueler-offen');
await st.getByRole('button', { name: 'Antworten abgeben' }).click();
await settle(pv, 2500);
await shot(pv, 'beamer-offen');
const openList = t.locator('section, div', { has: t.getByRole('heading', { name: 'Offene Antworten' }) }).last();
await openList.scrollIntoViewIfNeeded();
await settle(t, 1500);
await openList.screenshot({ path: path.join(out, 'offene-antworten.png') });
await done('open');

// end of the lesson
await t.getByRole('button', { name: 'Präsentation beenden' }).first().click();
await t.getByRole('dialog').waitFor();
await settle(t);
await shot(t, 'beenden-kurs');
await t.getByRole('dialog').getByRole('button', { name: 'Präsentation beenden' }).click();
await settle(t, 1500);
await pv.close();

await t.goto(`${TEACHER}/courses/${courseId}`);
await t.getByRole('tab', { name: /Teilnahme/ }).click();
await settle(t, 1000);
await shot(t, 'kurs-teilnahme');
await t.getByRole('button', { name: /Offene Antworten/ }).first().click();
await t.getByRole('dialog').waitFor();
await settle(t, 800);
await shot(t, 'kurs-offene-antworten');
await t.keyboard.press('Escape');
await settle(t);
await t.getByRole('tab', { name: /Schüler:innen/ }).click();
await settle(t, 800);
await shot(t, 'kurs-schueler');

await st.goto(`${STUDENT}/courses`);
await st.getByText('Programmieren 1AHIF').first().click();
await settle(st, 1500);
await shot(st, 'schueler-kurs', { fullPage: true });
await done('after');

// name sign-in window (for students without mail)
await t.getByRole('tab', { name: /Foliensätze/ }).click();
await t.getByRole('button', { name: 'Anmeldung per Name erlauben' }).click();
await settle(t, 1000);
await shot(t, 'kurs-anmeldung-per-name');
await t.getByRole('button', { name: 'Beenden' }).first().click().catch(() => {});

// ---------- ad-hoc presentation with a review code ----------
await t.goto(`${TEACHER}/decks`);
await t.locator('li, article, div', { hasText: /^Arrays/ }).first().waitFor().catch(() => {});
await t.getByRole('button', { name: 'Präsentieren' }).first().click();
await t.waitForURL(/presentations\/\d+/);
await settle(t, 1200);
const adhoc = await api(`/teacher/presentations/${t.url().match(/presentations\/(\d+)/)[1]}`, { token: teacherToken });
const adhocCode = adhoc.liveCode ?? adhoc.presentation?.liveCode;
const guest = await newPage(phone);
await guest.goto(`${STUDENT}/?code=${adhocCode}`);
await guest.getByLabel('Dein Name').waitFor();
await guest.getByLabel('Dein Name').fill('Greta Maier');
await settle(guest);
await shot(guest, 'spontan-name');
await guest.getByRole('button', { name: 'Präsentation beitreten' }).click();
await settle(t, 2000);
await shot(t, 'spontan-steuerung');
await t.getByRole('button', { name: 'Nächste Folie' }).click();
await t.getByRole('button', { name: 'Nächste Folie' }).click();
await t.getByRole('button', { name: 'Präsentation beenden' }).first().click();
await t.getByRole('dialog').waitFor();
await settle(t);
await shot(t, 'beenden-spontan');
await t.getByRole('dialog').getByText('Ganzer Foliensatz').click();
await t.getByRole('dialog').getByRole('button', { name: 'Präsentation beenden' }).click();
await t.getByText('Poste diesen Code').waitFor();
await settle(t);
await shot(t, 'nachlese-code-erstellt');
await t.goto(`${TEACHER}/review-codes`);
await settle(t, 1000);
await shot(t, 'nachlese-codes');
await done('adhoc');

await browser.close();
console.log(`done, screenshots in ${out}`);
