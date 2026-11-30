import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';

/** An expected failure: printed as `error: <message>`, exit code 1 (2 for conflicts). */
export class CliError extends Error {
  constructor(message, code = 1) {
    super(message);
    this.exitCode = code;
  }
}

export const sha256 = (buf) => crypto.createHash('sha256').update(buf).digest('hex');

/** Text from the server or a deck is untrusted: no escape sequences or other control characters on the terminal. */
export function clean(value, max = 300) {
  const s = String(value ?? '').replace(/[\u0000-\u001f\u007f-\u009f\u2028\u2029]+/g, ' ');
  return s.length > max ? `${s.slice(0, max)}...` : s;
}

/** Writes `data` next to `file` and renames it over it, so an interrupted command never leaves a half-written file. */
export function atomicWrite(file, data, mode = 0o644) {
  const tmp = path.join(path.dirname(file), `.${path.basename(file)}.${process.pid}.${crypto.randomBytes(4).toString('hex')}.tmp`);
  let fd;
  try {
    fd = fs.openSync(tmp, 'wx', mode);
    fs.writeFileSync(fd, data);
    fs.fsyncSync(fd);
    fs.closeSync(fd);
    fd = undefined;
    fs.chmodSync(tmp, mode);
    fs.renameSync(tmp, file);
  } catch (err) {
    if (fd !== undefined) fs.closeSync(fd);
    fs.rmSync(tmp, { force: true });
    throw err;
  }
}
