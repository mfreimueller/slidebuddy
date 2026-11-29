process.env.TZ = 'UTC';

import { serve } from '@hono/node-server';
import { app } from './app.js';
import { config } from './config.js';
import { getDb } from './db/connection.js';
import { runMigrations } from './db/migrate.js';
import { getRoster } from './lib/roster/index.js';
import { expireStale } from './lib/presentations.js';

await runMigrations(getDb());
const { port } = config();
serve({ fetch: app.fetch, port });
console.log(`slidebuddy-backend listening on :${port}`);

const roster = getRoster();
if (roster) {
  const listing = await roster.reload();
  console.log(`roster: ${listing.courses.length} course(s), ${listing.errors.length} error(s)`);
  for (const e of listing.errors) console.error(`roster error in ${e.file}: ${e.message}`);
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
