import { beforeEach, describe, expect, it } from 'vitest';
import { hit, recordFailure, releaseHit, resetRateLimits, tooManyFailures, trackedKeys } from '../src/lib/rate_limit.js';

beforeEach(() => resetRateLimits());

const MINUTE = 60_000;
const DAY = 24 * 60 * MINUTE;

describe('hit', () => {
  it('allows max hits per window, then refuses without counting', () => {
    for (let i = 0; i < 3; i++) expect(hit('k', 3, MINUTE, 1000 + i)).toBe(true);
    expect(hit('k', 3, MINUTE, 2000)).toBe(false);
    expect(hit('k', 3, MINUTE, 1000 + MINUTE)).toBe(true); // the first hit left the window
  });

  it('releaseHit takes back the latest hit', () => {
    expect(hit('k', 1, MINUTE, 1000)).toBe(true);
    expect(hit('k', 1, MINUTE, 1001)).toBe(false);
    releaseHit('k');
    expect(hit('k', 1, MINUTE, 1002)).toBe(true);
    releaseHit('unknown'); // no effect
  });

  it('bounds the map to 10 000 keys', () => {
    for (let i = 0; i < 25_000; i++) hit(`flood:${i}`, 5, MINUTE, 1000);
    expect(trackedKeys().hits).toBeLessThanOrEqual(10_000);
  });

  it('drops expired keys before anything else', () => {
    for (let i = 0; i < 10_000; i++) hit(`old:${i}`, 5, MINUTE, 1000);
    hit('hot', 5, MINUTE, 1000 + 2 * MINUTE); // map is full: the sweep drops every expired key
    expect(trackedKeys().hits).toBe(1);
  });

  it('keeps a key busy with hits while a flood of one-hit keys passes by', () => {
    for (let i = 0; i < 5; i++) hit('victim', 5, DAY, 1000);
    for (let i = 0; i < 40_000; i++) hit(`flood:${i}`, 5, DAY, 2000);
    expect(hit('victim', 5, DAY, 3000)).toBe(false); // still at its limit: the counter survived
  });

  it('prunes each key by its own window (24 h survives, 1 min goes)', () => {
    hit('long', 20, DAY, 0);
    for (let i = 0; i < 9_999; i++) hit(`short:${i}`, 5, MINUTE, 0);
    hit('new', 5, MINUTE, 3_600_000); // full map, one hour later: sweep
    expect(trackedKeys().hits).toBe(2);
    for (let i = 0; i < 19; i++) hit('long', 20, DAY, 3_600_000);
    expect(hit('long', 20, DAY, 3_600_001)).toBe(false); // the hit from an hour ago still counts
  });

  it('does not sweep on every call at the limit', () => {
    for (let i = 0; i < 10_000; i++) hit(`k:${i}`, 5, DAY, 1000);
    hit('trigger', 5, DAY, 1000); // one sweep down to the low-water mark
    const after = trackedKeys().hits;
    expect(after).toBeLessThan(9_500);
    hit('next', 5, DAY, 1000);
    expect(trackedKeys().hits).toBe(after + 1); // no further eviction until the map is full again
  });
});

describe('failures', () => {
  it('tooManyFailures as a check stores nothing', () => {
    for (let i = 0; i < 1000; i++) expect(tooManyFailures(`probe:${i}`, 3, MINUTE, 1000)).toBe(false);
    expect(trackedKeys().failures).toBe(0);
  });

  it('counts recorded failures inside the key window only', () => {
    for (let i = 0; i < 3; i++) recordFailure('f', 3, MINUTE, 1000);
    expect(tooManyFailures('f', 3, MINUTE, 1500)).toBe(true);
    expect(tooManyFailures('f', 3, MINUTE, 1000 + MINUTE)).toBe(false);
  });

  it('keeps at most max timestamps per key and stays bounded', () => {
    for (let i = 0; i < 100; i++) recordFailure('f', 3, MINUTE, 1000 + i);
    expect(tooManyFailures('f', 3, MINUTE, 2000)).toBe(true);
    for (let i = 0; i < 25_000; i++) recordFailure(`g:${i}`, 3, MINUTE, 1000);
    expect(trackedKeys().failures).toBeLessThanOrEqual(10_000);
  });
});
