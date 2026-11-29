process.env.TZ = 'UTC';

import { serve } from '@hono/node-server';
import { app } from './app.js';
import { config } from './config.js';
import { getDb } from './db/connection.js';
import { runMigrations } from './db/migrate.js';
import { expireStale } from './lib/presentations.js';

await runMigrations(getDb());
const { port } = config();
serve({ fetch: app.fetch, port });
console.log(`slidebuddy-backend listening on :${port}`);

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
