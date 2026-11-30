import type { Context, Next } from 'hono';
import { AppError } from '../errors.js';
import { clientIp } from './http.js';

// In-memory, fixed per process. Fine for a single Node process on Uberspace.

/** Most keys either map holds. */
const MAX_KEYS = 10_000;
/** A sweep shrinks a full map to this size, so the next 1 000 new keys need no sweep (amortised O(1)). */
const LOW_WATER = 9_000;

interface Entry {
  /** Ascending timestamps; never longer than the key's max. */
  times: number[];
  /** The key's own window, so pruning expires it correctly (24 h for PINs, 15 min for mails, ...). */
  windowMs: number;
}

/**
 * A bounded map of sliding-window counters. Map order is least-recently-used first (a touched key is
 * re-inserted). When a new key finds the map full, one sweep drops expired keys, then, if still needed,
 * the keys with the fewest hits (least recently used among equals) down to LOW_WATER.
 *
 * Why fewest hits first: someone flooding fresh keys leaves each with one hit, while the counters worth
 * protecting (a victim's or the flooder's own, close to their limit) have many. The flood therefore evicts
 * itself and other cold keys, and cannot cheaply reset a counter that matters.
 */
class Counters {
  private readonly map = new Map<string, Entry>();

  get size(): number {
    return this.map.size;
  }

  clear(): void {
    this.map.clear();
  }

  /** Timestamps of the key inside its window, without storing anything. */
  count(key: string, windowMs: number, now: number): number {
    const e = this.map.get(key);
    if (!e) return 0;
    let n = 0;
    for (const t of e.times) if (now - t < windowMs) n++;
    return n;
  }

  /** Counts one more event unless the key already has `max` in its window; false = refused (nothing counted). */
  add(key: string, max: number, windowMs: number, now: number, force = false): boolean {
    let e = this.map.get(key);
    if (e) this.map.delete(key); // re-inserted below: most recently used
    else {
      if (this.map.size >= MAX_KEYS) this.makeRoom(now);
      e = { times: [], windowMs };
    }
    e.windowMs = windowMs;
    e.times = e.times.filter((t) => now - t < windowMs);
    const ok = force || e.times.length < max;
    if (ok) {
      e.times.push(now);
      if (e.times.length > max) e.times.shift();
    }
    this.map.set(key, e);
    return ok;
  }

  /** Takes back the latest event of a key (a reservation that turned out to be a success). */
  release(key: string): void {
    const e = this.map.get(key);
    if (!e) return;
    e.times.pop();
    if (e.times.length === 0) this.map.delete(key);
  }

  private makeRoom(now: number): void {
    for (const [k, e] of this.map) {
      if (e.times.every((t) => now - t >= e.windowMs)) this.map.delete(k);
    }
    const excess = this.map.size - LOW_WATER;
    if (excess <= 0) return;
    // Array.sort is stable: equal hit counts stay in least-recently-used order.
    const coldest = [...this.map].sort((a, b) => a[1].times.length - b[1].times.length).slice(0, excess);
    for (const [k] of coldest) this.map.delete(k);
  }
}

const hits = new Counters();
const failures = new Counters();

export function hit(key: string, max: number, windowMs: number, now = Date.now()): boolean {
  return hits.add(key, max, windowMs, now);
}

/** Takes back the latest `hit` of a key: reserve with `hit` before the check, release on success. */
export function releaseHit(key: string): void {
  hits.release(key);
}

/** Number of keys currently held (for tests). */
export function trackedKeys(): { hits: number; failures: number } {
  return { hits: hits.size, failures: failures.size };
}

export function resetRateLimits(): void {
  hits.clear();
  failures.clear();
}

export function rateLimit(name: string, max: number, windowMs: number) {
  return async (c: Context, next: Next) => {
    if (!hit(`${name}:${clientIp(c)}`, max, windowMs)) {
      throw new AppError(429, 'RATE_LIMITED', 'Too many requests. Please wait a moment.');
    }
    await next();
  };
}

// Counts only failures. A whole class shares one school IP, so successful joins must never be
// limited, while someone guessing codes runs into the wall quickly.

/** A mere check: stores nothing, not even an empty entry. */
export function tooManyFailures(key: string, max: number, windowMs: number, now = Date.now()): boolean {
  return failures.count(key, windowMs, now) >= max;
}

export function recordFailure(key: string, max: number, windowMs: number, now = Date.now()): void {
  failures.add(key, max, windowMs, now, true);
}

export function resetFailureLimits(): void {
  failures.clear();
}
