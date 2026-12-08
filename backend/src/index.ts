process.env.TZ = 'UTC';

import { serve } from '@hono/node-server';
import { app } from './app.js';
import { config } from './config.js';
import { validateProviders } from './auth/registry.js';
import { getDb } from './db/connection.js';
import { runMigrations } from './db/migrate.js';
import { getRoster, loadDeletedYears } from './lib/roster/index.js';
import { ensureArchived } from './lib/school_years.js';
import { expireStale } from './lib/presentations.js';

// A bad AUTH_PROVIDERS / policy setting stops the server here.
validateProviders();
await runMigrations(getDb());
const { port } = config();
serve({ fetch: app.fetch, port });
console.log(`slidebuddy-backend listening on :${port}`);

await loadDeletedYears(getDb());
async function archive(): Promise<void> {
  try {
    const years = await ensureArchived(getDb());
    if (years.length > 0) console.log(`archived school year(s): ${years.join(', ')}`);
  } catch (err) {
    console.error('archiving school years failed', err);
  }
}

const roster = getRoster();
if (roster) {
  const listing = await roster.reload();
  console.log(`roster: ${listing.courses.length} course(s), ${listing.errors.length} error(s)`);
  for (const e of listing.errors) console.error(`roster error in ${e.file}: ${e.message}`);
  await archive();
} else {
  console.log('roster: disabled (ROSTER_DIR not set)');
}

// Presentations the teacher walked away from (12 h without activity) are deleted together with
// their participants and answers. Not part of app.ts so tests never start the timer.
const SWEEP_INTERVAL_MS = 10 * 60_000;
setInterval(() => {
  expireStale(getDb()).then(
    (n) => {
      if (n > 0) console.log(`expired ${n} idle presentation(s)`);
    },
    (err) => console.error('expiry sweep failed', err)
  );
}, SWEEP_INTERVAL_MS).unref();

// A year ends at midnight without any request; check once a day (and a roster reload does it too).
const DAY_MS = 24 * 60 * 60_000;
setInterval(() => {
  const r = getRoster();
  if (!r) return;
  r.reloadIfChanged().then(archive, (err) => console.error('roster reload failed', err));
}, DAY_MS).unref();
