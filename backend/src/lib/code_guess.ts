import type { Context } from 'hono';
import { AppError } from '../errors.js';
import { clientIp } from './http.js';
import { recordFailure, tooManyFailures } from './rate_limit.js';

// Wrong codes are counted per client address; 300 in ten minutes is far beyond any typo storm
// in a classroom but makes guessing codes pointless. Successful requests are never limited:
// a whole class shares one school IP. Lookup, join and the review route share the counter.
const GUESS_LIMIT = 300;
const GUESS_WINDOW_MS = 10 * 60_000;

/** Throws 429 when this address guessed too many wrong codes. Call before looking a code up. */
export function assertNotGuessing(c: Context): void {
  if (tooManyFailures(`guess:${clientIp(c)}`, GUESS_LIMIT, GUESS_WINDOW_MS)) {
    throw new AppError(429, 'RATE_LIMITED', 'Too many wrong codes. Please wait a few minutes.');
  }
}

/** Counts a wrong guess against the client address. */
export function recordGuessMiss(c: Context): void {
  recordFailure(`guess:${clientIp(c)}`, GUESS_LIMIT, GUESS_WINDOW_MS);
}

/** Counts the miss and answers 404. */
export function codeNotFound(c: Context): never {
  recordGuessMiss(c);
  throw new AppError(404, 'CODE_NOT_FOUND', 'We couldn’t find anything with this code.');
}
