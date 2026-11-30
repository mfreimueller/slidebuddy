import readline from 'node:readline';
import { parseArgs } from 'node:util';
import { CliError, clean } from './util.mjs';
import * as cmd from './commands.mjs';

export const HELP = `slidebuddy: edit SlideBuddy decks as local files

Usage: slidebuddy <command> [options]

  login <https://domain>        read the token from stdin (or set SLIDEBUDDY_TOKEN / SLIDEBUDDY_URL)
  list [--json]                 decks: slug, folder, title, slides, courses, last edit, error
  new --title <t> [--folder <f>]  create a deck and pull it into ./<slug>
  pull <slug> [dir]             write a working copy (default ./<slug>); refuses to overwrite local changes
  pull --merge [dir]            three-way merge of the server version into the working copy
  status                        local changes, server moved on, new or changed images
  diff                          unified diff of deck.md against .slidebuddy/base.md
  check                         render every slide on the server; lists all slide errors and missing images
  preview --slide <n> | --all   PNGs (1280x720, headless Chrome; CHROME_PATH) in .slidebuddy/preview/
  push [--dry-run] [--allow-shift]  check, upload new images, save deck.md
  help                          this text

Working copy commands (status, diff, check, preview, push) run in the current folder; -C <dir> picks another.
Exit codes: 0 ok, 1 error, 2 conflict (the server changed, or merge markers were left).
Working copies contain exercise solutions: keep them out of public repositories.
`;

const COMMANDS = {
  login: { run: cmd.login, options: {} },
  list: { run: cmd.list, options: { json: { type: 'boolean' } } },
  new: { run: cmd.newDeck, options: { title: { type: 'string' }, folder: { type: 'string' } } },
  pull: { run: cmd.pull, options: { merge: { type: 'boolean' } } },
  status: { run: cmd.status, options: { C: { type: 'string', short: 'C' } } },
  diff: { run: cmd.diff, options: { C: { type: 'string', short: 'C' } } },
  check: { run: cmd.check, options: { C: { type: 'string', short: 'C' } } },
  preview: { run: cmd.preview, options: { C: { type: 'string', short: 'C' }, slide: { type: 'string' }, all: { type: 'boolean' } } },
  push: { run: cmd.push, options: { C: { type: 'string', short: 'C' }, 'dry-run': { type: 'boolean' }, 'allow-shift': { type: 'boolean' } } },
};

function readSecretFrom(stdin, stderr, prompt) {
  if (!stdin.isTTY) {
    return new Promise((resolve, reject) => {
      const chunks = [];
      stdin.on('data', (c) => chunks.push(c));
      stdin.on('end', () => resolve(Buffer.concat(chunks).toString('utf8').trim()));
      stdin.on('error', reject);
    });
  }
  return new Promise((resolve, reject) => {
    stderr.write(prompt);
    let value = '';
    stdin.setRawMode(true);
    stdin.resume();
    stdin.setEncoding('utf8');
    const done = (fn) => {
      stdin.setRawMode(false);
      stdin.pause();
      stdin.removeListener('data', onData);
      stderr.write('\n');
      fn();
    };
    const onData = (chunk) => {
      for (const ch of chunk) {
        if (ch === '\r' || ch === '\n') return done(() => resolve(value.trim()));
        if (ch === '\u0003') return done(() => reject(new CliError('Cancelled.', 130)));
        if (ch === '\u007f' || ch === '\b') value = value.slice(0, -1);
        else if (ch >= ' ') value += ch;
      }
    };
    stdin.on('data', onData);
  });
}

export function makeContext(overrides = {}) {
  const stdin = overrides.stdin ?? process.stdin;
  const ctx = {
    env: process.env,
    cwd: process.cwd(),
    fetch: globalThis.fetch,
    interactive: Boolean(stdin.isTTY && process.stdout.isTTY),
    out: (s) => process.stdout.write(`${s}\n`),
    err: (s) => process.stderr.write(`${s}\n`),
    readSecret: (prompt) => readSecretFrom(stdin, process.stderr, prompt),
    confirm: (q) =>
      new Promise((resolve) => {
        const rl = readline.createInterface({ input: stdin, output: process.stderr });
        rl.question(q, (a) => {
          rl.close();
          resolve(/^y(es)?$/i.test(a.trim()));
        });
      }),
    ...overrides,
  };
  return ctx;
}

/** Runs the CLI; returns the exit code. */
export async function main(argv, ctx = makeContext()) {
  const [name, ...rest] = argv;
  try {
    if (name === undefined || name === 'help' || name === '--help' || name === '-h') {
      ctx.out(HELP.trimEnd());
      return 0;
    }
    const spec = COMMANDS[name];
    if (!spec) throw new CliError(`Unknown command "${clean(name, 40)}". Run \`slidebuddy help\`.`);
    let parsed;
    try {
      parsed = parseArgs({ args: rest, options: spec.options, allowPositionals: true, strict: true });
    } catch (err) {
      throw new CliError(`${err.message} (see \`slidebuddy help\`)`);
    }
    await spec.run(ctx, parsed);
    return 0;
  } catch (err) {
    if (err instanceof CliError) {
      ctx.err(`error: ${err.message}`);
      return err.exitCode;
    }
    ctx.err(`error: ${clean(err?.message ?? err)}`);
    return 1;
  }
}
