import { describe, expect, it } from 'vitest';
import { app } from '../src/app.js';
import { clientAddress } from '../src/lib/http.js';
import { resetRateLimits } from '../src/lib/rate_limit.js';
import { useTestDb } from './helpers.js';

// The limiter test goes through the app, which reads presentations: give it a migrated database.
useTestDb();

describe('clientAddress', () => {
  const cases: [string, string | undefined, string[], string][] = [
    ['single public entry', '203.0.113.7', [], '203.0.113.7'],
    ['missing header', undefined, [], 'unknown'],
    ['empty header', '  ', [], 'unknown'],
    ['spoofed left entry is ignored', '1.1.1.1, 203.0.113.7', [], '203.0.113.7'],
    ['spoofed left entries behind a private proxy', '9.9.9.9, 198.51.100.4, 10.0.0.2', [], '198.51.100.4'],
    ['multiple private hops', '203.0.113.7, 10.1.1.1, 172.16.0.9, 192.168.1.1, 127.0.0.1, 169.254.1.1', [], '203.0.113.7'],
    ['only private entries', '10.0.0.1, 192.168.0.5', [], 'unknown'],
    ['172.32 is public', '172.32.0.1', [], '172.32.0.1'],
    ['trusted proxy from config', '203.0.113.7, 198.51.100.9', ['198.51.100.9'], '203.0.113.7'],
    ['untrusted address is not skipped', '203.0.113.7, 198.51.100.9', ['198.51.100.10'], '198.51.100.9'],
    ['ipv4 with port', '203.0.113.7:5123', [], '203.0.113.7'],
    ['bracketed ipv6 with port', '[2001:db8:1:2:3:4:5:6]:443', [], '2001:db8:1:2::/64'],
    ['bracketed ipv6 without port', '[2001:db8::1]', [], '2001:db8:0:0::/64'],
    ['garbage ends the search', '203.0.113.7, not-an-ip, 10.0.0.1', [], 'unknown'],
    ['garbage right-most', '203.0.113.7, <script>', [], 'unknown'],
    ['out-of-range octet is garbage', '999.1.1.1', [], 'unknown'],
    ['zone id is garbage', 'fe80::1%eth0', [], 'unknown'],
    ['ipv4-mapped public', '::ffff:203.0.113.7', [], '203.0.113.7'],
    ['ipv4-mapped hex form', '::ffff:cb00:7107', [], '203.0.113.7'],
    ['ipv4-mapped private is trusted', '203.0.113.7, ::ffff:10.0.0.1', [], '203.0.113.7'],
    ['ipv6 loopback, unique-local and link-local are trusted', '203.0.113.7, ::1, fd12:3456::1, fe80::1', [], '203.0.113.7'],
    ['ipv6 keyed by its /64', '2001:db8:aaaa:bbbb:1:2:3:4', [], '2001:db8:aaaa:bbbb::/64'],
    ['ipv6 trusted proxy from config', '2001:db8::1, 2001:db8::99', ['2001:db8::99'], '2001:db8:0:0::/64'],
    ['spaces around entries', ' 1.1.1.1 ,   203.0.113.7  ', [], '203.0.113.7'],
  ];
  it.each(cases)('%s', (_name, header, trusted, expected) => {
    expect(clientAddress(header, trusted)).toBe(expected);
  });

  it('keys two addresses of one /64 identically and different /64s apart', () => {
    expect(clientAddress('2001:db8:1:2::1', [])).toBe(clientAddress('2001:db8:1:2:ffff::9', []));
    expect(clientAddress('2001:db8:1:3::1', [])).not.toBe(clientAddress('2001:db8:1:2::1', []));
  });
});

describe('guess limiter keyed by the client address', () => {
  it('rotating the first X-Forwarded-For value does not evade the limiter', async () => {
    resetRateLimits();
    const lookup = (xff: string) =>
      app.request('/api/student/lookup', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'X-Forwarded-For': xff },
        body: JSON.stringify({ code: 'ZZZZZZ' }),
      });
    for (let i = 0; i < 300; i++) expect((await lookup(`1.2.${i >> 8}.${i & 255}, 203.0.113.50`)).status).toBe(404);
    expect((await lookup('9.9.9.9, 203.0.113.50')).status).toBe(429);
    expect((await lookup('9.9.9.9, 203.0.113.51')).status).toBe(404);
    resetRateLimits();
  });
});
