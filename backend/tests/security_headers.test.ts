import { describe, expect, it, vi } from 'vitest';
import { app } from '../src/app.js';
import { getDeckStore } from '../src/lib/decks/store.js';
import { signedInTeacher, useTestDb } from './helpers.js';

const t = useTestDb();

// docs/spec-security-hardening.md §6: every response, errors and preflights included.
const expectHardened = (res: Response) => {
  expect(res.headers.get('X-Content-Type-Options')).toBe('nosniff');
  expect(res.headers.get('Referrer-Policy')).toBe('no-referrer');
};

describe('security headers', () => {
  it('are on a normal response', async () => {
    expectHardened(await app.request('/api/health'));
  });

  it('are on a 404', async () => {
    const res = await app.request('/api/nope');
    expect(res.status).toBe(404);
    expectHardened(res);
  });

  it('are on an error response (401, 400, 413)', async () => {
    const unauthorized = await app.request('/api/teacher/decks');
    expect(unauthorized.status).toBe(401);
    expectHardened(unauthorized);
    const invalid = await app.request('/api/student/lookup', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{' });
    expect(invalid.status).toBeGreaterThanOrEqual(400);
    expectHardened(invalid);
    const tooLarge = await app.request('/api/student/lookup', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'Content-Length': String(10 * 1024 * 1024) },
      body: '{}',
    });
    expect(tooLarge.status).toBe(413);
    expectHardened(tooLarge);
  });

  it('are on an unexpected error (500)', async () => {
    const teacher = await signedInTeacher(t.current().db, 'headers@example.org', 'Hdr');
    const quiet = vi.spyOn(console, 'error').mockImplementation(() => {});
    const boom = vi.spyOn(getDeckStore(), 'list').mockRejectedValue(new Error('boom'));
    try {
      const res = await teacher.call('GET', '/api/teacher/decks');
      expect(res.status).toBe(500);
      expectHardened(res);
    } finally {
      boom.mockRestore();
      quiet.mockRestore();
    }
  });

  it('are on a CORS preflight', async () => {
    const res = await app.request('/api/health', { method: 'OPTIONS', headers: { Origin: 'http://localhost:5173', 'Access-Control-Request-Method': 'GET' } });
    expectHardened(res);
  });

  it('are on a deck asset that is not there', async () => {
    expectHardened(await app.request('/api/decks/none/assets/x.png'));
  });
});
