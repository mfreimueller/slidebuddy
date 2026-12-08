import { parseArgs } from 'node:util';
import { config } from '../config.js';
import { getDb } from '../db/connection.js';
import { runMigrations } from '../db/migrate.js';
import { formatReport, importDecks } from '../lib/decks/import.js';
import { getDeckStore } from '../lib/decks/store.js';

const USAGE =
  'Usage: decks:import [<dir>] [--themes <dir>] [--dry-run] [--force] [--pins-from-git] [--owner <email>]\n' +
  '<dir> defaults to DECKS_DIR; --themes defaults to DECKS_THEMES_DIR or "themes" (relative to <dir>).' +
  '\n--owner (default OWNERSHIP_ADMIN_EMAIL) is the registered teacher who owns new decks.';

let args;
try {
  args = parseArgs({
    allowPositionals: true,
    options: {
      themes: { type: 'string' },
      'dry-run': { type: 'boolean', default: false },
      force: { type: 'boolean', default: false },
      'pins-from-git': { type: 'boolean', default: false },
      owner: { type: 'string' },
      help: { type: 'boolean', short: 'h', default: false },
    },
  });
} catch (e) {
  console.error(`${(e as Error).message}\n${USAGE}`);
  process.exit(2);
}
const cfg = config();
const dir = args.positionals[0] || cfg.decksDir;
if (args.values.help || !dir || args.positionals.length > 1) {
  console.error(USAGE);
  process.exit(args.values.help ? 0 : 2);
}

const db = getDb();
let code = 0;
try {
  const dryRun = args.values['dry-run'];
  // A dry run does not change the schema either: it needs an already migrated database.
  if (!dryRun) await runMigrations(db);
  const report = await importDecks(getDeckStore(), db, {
    dir,
    themesDir: args.values.themes ?? cfg.decksThemesDir,
    dryRun,
    force: args.values.force,
    pinsFromGit: args.values['pins-from-git'],
    ownerEmail: args.values.owner ?? cfg.ownershipAdminEmail,
  });
  console.log(formatReport(report, { dryRun }));
  if (report.counts.error > 0) code = 1;
} catch (e) {
  console.error((e as Error).message);
  code = 1;
} finally {
  await db.close();
}
process.exit(code);
