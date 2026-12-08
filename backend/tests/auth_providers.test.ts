import { describe, it, expect, beforeEach, beforeAll, afterEach } from 'vitest';
import type { Context } from 'hono';
import { app } from '../src/app.js';
import { AppError } from '../src/errors.js';
import { loadProviders, registerProvider, resetProviders } from '../src/auth/registry.js';
import type { PasswordProvider, RedirectProvider, VerifiedIdentity } from '../src/auth/types.js';
import { runMigrations } from '../src/db/migrate.js';
import { resetRateLimits } from '../src/lib/rate_limit.js';
import { addTeacher } from '../src/lib/teachers.js';
import { useTestDb } from './helpers.js';

const t = useTestDb();

// The fake IdP: the callback reads the identity to return from the `who` query parameter.
const IDENTITIES: Record<string, VerifiedIdentity> = {
  known: { provider: 'fakeidp', subject: 'u-known', email: 'Known@School.edu', emailVerified: true, displayName: 'Known Teacher' },
  unverified: { provider: 'fakeidp', subject: 'u-unverified', email: 'known@school.edu', emailVerified: false, displayName: null },
  stranger: { provider: 'fakeidp', subject: 'u-stranger', email: 'stranger@school.edu', emailVerified: true, displayName: 'Stranger' },
  outsider: { provider: 'fakeidp', subject: 'u-outsider', email: 'out@elsewhere.org', emailVerified: true, displayName: 'Outsider' },
};

const fakeIdp: RedirectProvider = {
  id: 'fakeidp',
  label: 'Fake IdP',
  kind: 'redirect',
  async start({ state, redirectUri }) {
    return { url: `https://idp.example/auth?state=${state}&redirect_uri=${encodeURIComponent(redirectUri)}`, stash: 'nonce-1' };
  },
  async callback(c: Context, ctx) {
    if (ctx.stash !== 'nonce-1') throw new Error('stash lost');
    const id = IDENTITIES[c.req.query('who') ?? ''];
    if (!id) throw new Error('boom: code=secret-code');
    return id;
  },
};

const fakePassword: PasswordProvider = {
  id: 'fakeldap',
  label: 'Fake LDAP',
  kind: 'password',
  async verify(username, password) {
    if (password !== 'correct horse') throw new AppError(401, 'INVALID_CREDENTIALS', 'Wrong username or password.');
    return { provider: 'fakeldap', subject: username, email: `${username}@school.edu`, emailVerified: true, displayName: username };
  },
};

beforeAll(async () => {
  await addTeacher(t.current().db, 'known@school.edu', 'Known Teacher');
});
beforeEach(() => {
  resetRateLimits();
  resetProviders();
  registerProvider(fakeIdp);
  registerProvider(fakePassword);
});
afterEach(() => {
  resetProviders();
  delete process.env.AUTH_PROVIDERS;
  delete process.env.AUTH_EMAIL_POLICY;
  delete process.env.AUTH_EMAIL_ALLOWED_EMAIL_DOMAINS;
});

const post = (path: string, body: unknown) =>
  app.request(path, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });

// Runs start, returns the cookie header to send back and the state the IdP got.
async function start(): Promise<{ cookie: string; state: string }> {
  const res = await app.request('/api/teacher/auth/fakeidp/start');
  expect(res.status).toBe(302);
  const setCookie = res.headers.get('set-cookie')!;
  expect(setCookie).toMatch(/HttpOnly/i);
  expect(setCookie).toMatch(/SameSite=Lax/i);
  expect(setCookie).toMatch(/Path=\/api\/teacher\/auth/);
  expect(setCookie).toMatch(/Max-Age=600/);
  const state = new URL(res.headers.get('location')!).searchParams.get('state')!;
  expect(new URL(decodeURIComponent(new URL(res.headers.get('location')!).searchParams.get('redirect_uri')!)).pathname).toBe(
    '/api/teacher/auth/fakeidp/callback'
  );
  return { cookie: setCookie.split(';')[0]!, state };
}

const callback = (who: string, state: string, cookie?: string) =>
  app.request(`/api/teacher/auth/fakeidp/callback?who=${who}&state=${encodeURIComponent(state)}`, {
    headers: cookie ? { Cookie: cookie } : {},
  });

const errorOf = (res: Response) => new URL(res.headers.get('location')!).searchParams.get('error');

describe('GET /api/teacher/auth/providers', () => {
  it('lists the enabled providers', async () => {
    const res = await app.request('/api/teacher/auth/providers');
    expect(await res.json()).toEqual([
      { id: 'email', label: 'E-Mail-Link', kind: 'email-link' },
      { id: 'fakeidp', label: 'Fake IdP', kind: 'redirect' },
      { id: 'fakeldap', label: 'Fake LDAP', kind: 'password' },
    ]);
  });
});

describe('registry startup validation', () => {
  it('defaults to the email provider', () => {
    expect([...loadProviders().keys()]).toEqual(['email']);
  });

  it('rejects an unknown provider id', () => {
    process.env.AUTH_PROVIDERS = 'email,nope';
    expect(() => loadProviders()).toThrow(/Unknown AUTH_PROVIDERS entry "nope"/);
  });

  it('rejects a bad policy', () => {
    process.env.AUTH_EMAIL_POLICY = 'whatever';
    expect(() => loadProviders()).toThrow(/unknown policy/);
  });

  it('requires allowed domains for auto-create', () => {
    process.env.AUTH_EMAIL_POLICY = 'auto-create';
    expect(() => loadProviders()).toThrow(/ALLOWED_EMAIL_DOMAINS/);
    process.env.AUTH_EMAIL_ALLOWED_EMAIL_DOMAINS = 'school.edu, Other.org';
    expect(loadProviders().get('email')!.policy).toEqual({ provisioning: 'auto-create', allowedEmailDomains: ['school.edu', 'other.org'] });
  });

  it('rejects an empty list', () => {
    process.env.AUTH_PROVIDERS = ' , ';
    expect(() => loadProviders()).toThrow(/at least one/);
  });
});

describe('redirect provider flow', () => {
  it('rejects a state mismatch and a missing cookie with 400', async () => {
    const { cookie } = await start();
    const bad = await callback('known', 'other-state', cookie);
    expect(bad.status).toBe(400);
    expect(await bad.json()).toMatchObject({ error: 'STATE_MISMATCH' });

    const { state } = await start();
    expect((await callback('known', state)).status).toBe(400);
  });

  it('signs a known teacher in: login token in the redirect, verified to a session', async () => {
    const { cookie, state } = await start();
    const res = await callback('known', state, cookie);
    expect(res.status).toBe(302);
    const location = new URL(res.headers.get('location')!);
    expect(location.origin + location.pathname).toBe('http://localhost:5174/auth/verify');
    const token = location.searchParams.get('token')!;

    const verified = await post('/api/teacher/auth/verify', { token });
    expect(verified.status).toBe(200);
    const body = (await verified.json()) as { token: string; teacher: { email: string } };
    expect(body.teacher.email).toBe('known@school.edu');
    const me = await app.request('/api/teacher/me', { headers: { Authorization: `Bearer ${body.token}` } });
    expect(me.status).toBe(200);

    // One-time.
    expect((await post('/api/teacher/auth/verify', { token })).status).toBe(400);

    // The identity is linked now: a different address at the IdP still resolves to the same teacher.
    const rows = await t.current().db<{ n: number }[]>`
      SELECT COUNT(*) AS n FROM teacher_identities WHERE provider = 'fakeidp' AND subject = 'u-known'
    `;
    expect(Number(rows[0]!.n)).toBe(1);
  });

  it('does not link an unverified email', async () => {
    const { cookie, state } = await start();
    const res = await callback('unverified', state, cookie);
    expect(res.status).toBe(302);
    expect(errorOf(res)).toBe('NOT_REGISTERED');
    expect(new URL(res.headers.get('location')!).pathname).toBe('/login');
    const rows = await t.current().db<{ n: number }[]>`SELECT COUNT(*) AS n FROM teacher_identities WHERE subject = 'u-unverified'`;
    expect(Number(rows[0]!.n)).toBe(0);
  });

  it('answers NOT_REGISTERED for an unknown teacher under existing-only', async () => {
    const { cookie, state } = await start();
    expect(errorOf(await callback('stranger', state, cookie))).toBe('NOT_REGISTERED');
    const rows = await t.current().db<{ n: number }[]>`SELECT COUNT(*) AS n FROM teachers WHERE email = 'stranger@school.edu'`;
    expect(Number(rows[0]!.n)).toBe(0);
  });

  it('auto-creates only within the allowed domains', async () => {
    registerProvider(fakeIdp, { provisioning: 'auto-create', allowedEmailDomains: ['School.edu'] });
    const first = await start();
    const created = await callback('stranger', first.state, first.cookie);
    expect(new URL(created.headers.get('location')!).pathname).toBe('/auth/verify');
    const rows = await t.current().db<{ displayName: string }[]>`
      SELECT display_name AS displayName FROM teachers WHERE email = 'stranger@school.edu'
    `;
    expect(rows[0]!.displayName).toBe('Stranger');
    // The new teacher also has an email identity (addTeacher).
    const emailIds = await t.current().db<{ n: number }[]>`
      SELECT COUNT(*) AS n FROM teacher_identities WHERE provider = 'email' AND subject = 'stranger@school.edu'
    `;
    expect(Number(emailIds[0]!.n)).toBe(1);

    const second = await start();
    expect(errorOf(await callback('outsider', second.state, second.cookie))).toBe('NOT_REGISTERED');
  });

  it('turns a provider failure into a generic error redirect without logging secrets', async () => {
    const logged: unknown[][] = [];
    const orig = console.error;
    console.error = (...args: unknown[]) => void logged.push(args);
    try {
      const { cookie, state } = await start();
      const res = await callback('nobody', state, cookie);
      expect(errorOf(res)).toBe('LOGIN_FAILED');
    } finally {
      console.error = orig;
    }
    // Message is logged (that is the diagnostic), but never the request URL with state or code.
    expect(JSON.stringify(logged)).not.toContain('state=');
  });

  it('returns 404 for the wrong kind or an unknown provider', async () => {
    expect((await app.request('/api/teacher/auth/fakeldap/start')).status).toBe(404);
    expect((await app.request('/api/teacher/auth/nope/callback')).status).toBe(404);
  });
});

describe('password provider', () => {
  it('signs a known teacher in', async () => {
    const res = await post('/api/teacher/auth/fakeldap/login', { username: 'known', password: 'correct horse' });
    expect(res.status).toBe(200);
    const body = (await res.json()) as { token: string; teacher: { email: string } };
    expect(body.teacher.email).toBe('known@school.edu');
    expect((await app.request('/api/teacher/me', { headers: { Authorization: `Bearer ${body.token}` } })).status).toBe(200);
  });

  it('answers 401 INVALID_CREDENTIALS for a wrong password', async () => {
    const res = await post('/api/teacher/auth/fakeldap/login', { username: 'known', password: 'wrong' });
    expect(res.status).toBe(401);
    expect(await res.json()).toMatchObject({ error: 'INVALID_CREDENTIALS' });
  });

  it('refuses an unregistered user with NOT_REGISTERED', async () => {
    const res = await post('/api/teacher/auth/fakeldap/login', { username: 'nobody', password: 'correct horse' });
    expect(res.status).toBe(403);
    expect(await res.json()).toMatchObject({ error: 'NOT_REGISTERED' });
  });

  it('is rate limited', async () => {
    for (let i = 0; i < 10; i++) {
      expect((await post('/api/teacher/auth/fakeldap/login', { username: 'known', password: 'wrong' })).status).toBe(401);
    }
    expect((await post('/api/teacher/auth/fakeldap/login', { username: 'known', password: 'correct horse' })).status).toBe(429);
  });

  it('is not served for other kinds', async () => {
    expect((await post('/api/teacher/auth/email/login', { username: 'a', password: 'b' })).status).toBe(404);
  });
});

describe('migration 0016', () => {
  it('backfills one email identity per teacher and is safe to run again', async () => {
    const db = t.current().db;
    const now = new Date();
    await db`INSERT INTO teachers (email, display_name, created_at) VALUES ('legacy@school.edu', 'Legacy', ${now})`;
    await db`DELETE FROM teacher_identities WHERE subject = 'legacy@school.edu'`;
    await db`DELETE FROM schema_migrations WHERE version >= 16`;
    await runMigrations(db);
    const rows = await db<{ subject: string; email: string }[]>`
      SELECT i.subject, t.email FROM teacher_identities i JOIN teachers t ON t.id = i.teacher_id WHERE i.provider = 'email'
    `;
    const teachers = await db<{ n: number }[]>`SELECT COUNT(*) AS n FROM teachers`;
    expect(rows).toHaveLength(Number(teachers[0]!.n));
    for (const r of rows) expect(r.subject).toBe(r.email);
  });

  it('removes identities with their teacher', async () => {
    const db = t.current().db;
    const { teacher } = await addTeacher(db, 'gone@school.edu', 'Gone');
    await db`DELETE FROM teachers WHERE id = ${teacher.id}`;
    const rows = await db<{ n: number }[]>`SELECT COUNT(*) AS n FROM teacher_identities WHERE teacher_id = ${teacher.id}`;
    expect(Number(rows[0]!.n)).toBe(0);
  });
});
