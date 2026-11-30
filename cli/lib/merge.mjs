import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFile } from 'node:child_process';
import { CliError } from './util.mjs';
import { MERGE_LOCAL, mergeServerLabel } from './workcopy.mjs';

function run(file, args, opts = {}) {
  return new Promise((resolve) => {
    execFile(file, args, { encoding: 'buffer', maxBuffer: 64 * 1024 * 1024, windowsHide: true, ...opts }, (error, stdout, stderr) => resolve({ error, stdout, stderr }));
  });
}

/** Three-way merge with `git merge-file` (no shell). Conflicts leave labelled markers: `<<<<<<< slidebuddy: local` ... `>>>>>>> slidebuddy: server rN`. */
export async function mergeThreeWay({ local, base, server, serverRevision }) {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'slidebuddy-merge-'));
  try {
    const files = { local: path.join(tmp, 'local'), base: path.join(tmp, 'base'), server: path.join(tmp, 'server') };
    fs.writeFileSync(files.local, local);
    fs.writeFileSync(files.base, base);
    fs.writeFileSync(files.server, server);
    const { error, stdout } = await run('git', ['merge-file', '-p', '-L', MERGE_LOCAL, '-L', 'slidebuddy: base', '-L', mergeServerLabel(serverRevision), files.local, files.base, files.server]);
    if (!error) return { merged: stdout, conflicts: 0 };
    if (error.code === 'ENOENT') throw new CliError('`git` is needed for pull --merge but was not found.');
    if (typeof error.code === 'number' && error.code >= 1 && error.code <= 127) return { merged: stdout, conflicts: error.code };
    throw new CliError('git merge-file failed.');
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
}

/** Unified diff of two files with `diff -u` (exit 1 means "different"). */
export async function unifiedDiff(a, b, labelA, labelB) {
  const { error, stdout } = await run('diff', ['-u', '-L', labelA, '-L', labelB, a, b]);
  if (error && error.code !== 1) {
    if (error.code === 'ENOENT') throw new CliError('`diff` was not found.');
    throw new CliError('diff failed.');
  }
  // Deck text is untrusted: no escape sequences on the terminal (tabs and line breaks stay).
  return stdout.toString('utf8').replace(/[\u0000-\u0008\u000b-\u001f\u007f-\u009f]/g, '');
}

export { run };
