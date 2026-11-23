import { describe, it, expect } from 'vitest';
import { app } from '../src/app.js';
import { useTestDb } from './helpers.js';

useTestDb();

describe('GET /api/health', () => {
  it('reports ok when the database is reachable', async () => {
    const res = await app.request('/api/health');
    expect(res.status).toBe(200);
    expect(await res.json()).toMatchObject({ status: 'ok', db: 'ok' });
  });
});

describe('unknown routes', () => {
  it('answer 404 with a JSON error', async () => {
    const res = await app.request('/api/nope');
    expect(res.status).toBe(404);
    expect(await res.json()).toMatchObject({ error: 'NOT_FOUND' });
  });
});
