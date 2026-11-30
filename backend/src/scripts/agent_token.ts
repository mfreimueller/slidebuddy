import { getDb } from '../db/connection.js';
import { runMigrations } from '../db/migrate.js';
import { createAgentToken, listAgentTokens, parseDays, revokeAgentToken } from '../lib/agent_tokens.js';

const USAGE = 'Usage: agent_token create <teacher email> <name> [--days 180] | list | revoke <id>';

function fail(message: string): never {
  console.error(message);
  process.exit(1);
}

const [command, ...rest] = process.argv.slice(2);
const daysAt = rest.indexOf('--days');
const daysArg = daysAt >= 0 ? rest[daysAt + 1] : undefined;
const args = daysAt >= 0 ? rest.filter((_, i) => i !== daysAt && i !== daysAt + 1) : rest;
if (daysAt >= 0 && daysArg === undefined) fail('--days needs a value.');

const iso = (d: Date | null) => (d ? new Date(d).toISOString() : '-');
const db = getDb();
try {
  if (command === 'create' && args.length === 2) {
    await runMigrations(db);
    const days = parseDays(daysArg);
    const { id, token, expiresAt, teacher } = await createAgentToken(db, args[0]!, args[1]!, days);
    console.log(`Created agent token #${id} for ${teacher.email}, expires ${iso(expiresAt)}.`);
    console.log('Shown only now, copy it:');
    console.log(token);
  } else if (command === 'list' && args.length === 0 && daysAt < 0) {
    await runMigrations(db);
    for (const t of await listAgentTokens(db)) {
      console.log([t.id, t.teacherEmail, t.name, iso(t.createdAt), iso(t.expiresAt), iso(t.lastUsedAt), iso(t.revokedAt)].join('\t'));
    }
  } else if (command === 'revoke' && args.length === 1 && daysAt < 0) {
    await runMigrations(db);
    if (!/^[1-9][0-9]*$/.test(args[0]!)) fail('The id must be a number (see list).');
    if (!(await revokeAgentToken(db, Number(args[0])))) fail(`No active token #${args[0]}.`);
    console.log(`Revoked token #${args[0]}.`);
  } else {
    fail(USAGE);
  }
} catch (err) {
  fail(err instanceof Error ? err.message : String(err));
} finally {
  await db.close();
}
