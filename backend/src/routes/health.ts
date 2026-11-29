import { Hono } from 'hono';
import { getDb } from '../db/connection.js';
import { API_VERSION } from '../lib/api_version.js';

export const health = new Hono();

health.get('/', async (c) => {
  let dbOk = true;
  try {
    await getDb()`SELECT 1`;
  } catch {
    dbOk = false;
  }
  return c.json(
    {
      status: dbOk ? 'ok' : 'degraded',
      db: dbOk ? 'ok' : 'down',
      apiVersion: API_VERSION,
      timestamp: new Date().toISOString()
    },
    dbOk ? 200 : 503
  );
});
