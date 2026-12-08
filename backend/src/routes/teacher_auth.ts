import { randomBytes, timingSafeEqual } from 'node:crypto';
import { Hono, type Context } from 'hono';
import { z } from 'zod';
import { getDb } from '../db/connection.js';
import { AppError } from '../errors.js';
import { config } from '../config.js';
import { parseJson, clientIp } from '../lib/http.js';
import { hit, rateLimit, recordFailure, tooManyFailures } from '../lib/rate_limit.js';
import { createSession, deleteSession, issueLoginToken, verifyLoginLink } from '../lib/teacher_auth.js';
import { teacherAuth, type TeacherVariables } from '../middleware/teacher_auth.js';
import { getProvider, providers } from '../auth/registry.js';
import { resolveTeacher } from '../auth/identity.js';
import { setFlowCookie, takeFlowCookie } from '../auth/cookies.js';
import type { LoginProvider, ProvisioningPolicy, VerifiedIdentity } from '../auth/types.js';

export const teacherAuthRoutes = new Hono<{ Variables: TeacherVariables }>();

const requestSchema = z.object({ email: z.string().trim().toLowerCase().email().max(255) });
const verifySchema = z.object({ token: z.string().min(10).max(200) });
const loginSchema = z.object({ username: z.string().trim().min(1).max(255), password: z.string().min(1).max(1024) });

const LINK_WINDOW_MS = 15 * 60 * 1000;
const LOGIN_FAIL_WINDOW_MS = 15 * 60 * 1000;

function entryOf<K extends LoginProvider['kind']>(
  id: string,
  kind: K
): { provider: Extract<LoginProvider, { kind: K }>; policy: ProvisioningPolicy } {
  const entry = getProvider(id);
  // Same answer for "unknown" and "wrong kind": no reason to describe what is enabled.
  if (!entry || entry.provider.kind !== kind) throw new AppError(404, 'NOT_FOUND', 'No such sign-in method.');
  return entry as never;
}

const providerId = (c: Context) => c.req.param('provider') ?? '';

// Session answer shared by every path that ends in a signed-in teacher.
async function sessionResponse(c: Context, teacher: { id: number; email: string; displayName: string }) {
  const session = await createSession(getDb(), teacher.id);
  return c.json({ token: session.token, expiresAt: session.expiresAt.toISOString(), teacher });
}

async function requestLink(c: Context, id: string) {
  const { provider } = entryOf(id, 'email-link');
  const { email } = await parseJson(c, requestSchema);
  // Limits apply whether or not the address exists, so they reveal nothing.
  // The address is checked (and consumed) first.
  if (!hit(`link-ip:${clientIp(c)}`, 20, LINK_WINDOW_MS)) {
    throw new AppError(429, 'RATE_LIMITED', 'Too many sign-in requests. Please try again in a few minutes.');
  }
  if (!hit(`link-email:${email}`, 5, LINK_WINDOW_MS)) {
    throw new AppError(
      429,
      'MAIL_LIMIT',
      'A sign-in mail was already sent to this address, if it is registered. The links in earlier mails still work: use one of them.'
    );
  }
  await provider.request(email);
  return c.json({ ok: true }, 202);
}

// Through the provider: its identity goes through resolveTeacher like every other sign-in.
async function verifyViaProvider(c: Context, id: string) {
  const { provider, policy } = entryOf(id, 'email-link');
  const { token } = await parseJson(c, verifySchema);
  const identity = await provider.verify(token);
  const teacher = await resolveTeacher(getDb(), identity, policy);
  return sessionResponse(c, teacher);
}

teacherAuthRoutes.get('/auth/providers', (c) =>
  c.json([...providers().values()].map(({ provider: p }) => ({ id: p.id, label: p.label, kind: p.kind })))
);

teacherAuthRoutes.post('/auth/:provider/request', (c) => requestLink(c, providerId(c)));
teacherAuthRoutes.post('/auth/:provider/verify', rateLimit('verify', 30, 60_000), (c) => verifyViaProvider(c, providerId(c)));

// Aliases for the email provider (CLI, mails already sent). /verify takes any login token, also the one a
// redirect callback issued, so it works when `email` itself is not enabled; the teacher was resolved at issue time.
teacherAuthRoutes.post('/auth/request-link', (c) => requestLink(c, 'email'));
teacherAuthRoutes.post('/auth/verify', rateLimit('verify', 30, 60_000), async (c) => {
  const { token } = await parseJson(c, verifySchema);
  const session = await verifyLoginLink(getDb(), token);
  return c.json({ token: session.token, expiresAt: session.expiresAt.toISOString(), teacher: session.teacher });
});

teacherAuthRoutes.post('/auth/:provider/login', rateLimit('login', 10, 60_000), async (c) => {
  const { provider, policy } = entryOf(providerId(c), 'password');
  const { username, password } = await parseJson(c, loginSchema);
  // Failures are counted per name too, so guessing one account's password from many addresses is slowed down.
  const userKey = `login-user:${provider.id}:${username.toLowerCase()}`;
  if (tooManyFailures(userKey, 10, LOGIN_FAIL_WINDOW_MS)) {
    throw new AppError(429, 'RATE_LIMITED', 'Too many failed sign-ins. Please try again in a few minutes.');
  }
  let identity: VerifiedIdentity;
  try {
    identity = await provider.verify(username, password);
  } catch (err) {
    if (err instanceof AppError && err.code === 'INVALID_CREDENTIALS') recordFailure(userKey, 10, LOGIN_FAIL_WINDOW_MS);
    throw err;
  }
  const teacher = await resolveTeacher(getDb(), identity, policy);
  return sessionResponse(c, teacher);
});

// Fixed redirect URI, registered at the IdP: <API origin>/api/teacher/auth/<id>/callback.
const redirectUri = (id: string) =>
  `${new URL(config().publicApiUrl ?? config().publicTeacherUrl).origin}/api/teacher/auth/${encodeURIComponent(id)}/callback`;

teacherAuthRoutes.get('/auth/:provider/start', rateLimit('auth-start', 30, 60_000), async (c) => {
  const id = providerId(c);
  const { provider } = entryOf(id, 'redirect');
  // Binds this browser to the flow: the callback must come back with the same value.
  const state = randomBytes(24).toString('base64url');
  const { url, stash } = await provider.start({ state, redirectUri: redirectUri(id) });
  setFlowCookie(c, id, { state, stash: stash ?? null });
  return c.redirect(url, 302);
});

teacherAuthRoutes.get('/auth/:provider/callback', rateLimit('verify', 30, 60_000), async (c) => {
  const id = providerId(c);
  const { provider, policy } = entryOf(id, 'redirect');
  // A browser navigation, so failures go back to the login page instead of showing JSON.
  const fail = (code: string) => c.redirect(`${config().publicTeacherUrl}/login?error=${encodeURIComponent(code)}`, 302);
  // A missing cookie or wrong state is not a normal user flow (stale tab, forged request): plain 400, no redirect.
  const flow = takeFlowCookie(c, id);
  if (!flow || !safeEqual(flow.state, c.req.query('state') ?? '')) {
    throw new AppError(400, 'STATE_MISMATCH', 'Sign-in failed. Please start again.');
  }
  try {
    const identity = await provider.callback(c, { redirectUri: redirectUri(id), stash: flow.stash ?? undefined });
    const teacher = await resolveTeacher(getDb(), identity, policy);
    // The session token never travels in a URL: the teacher app trades this one-time token at /auth/verify.
    const token = await issueLoginToken(getDb(), teacher.id);
    return c.redirect(`${config().publicTeacherUrl}/auth/verify?token=${token}`, 302);
  } catch (err) {
    if (err instanceof AppError) return fail(err.code);
    // Message only: errors from an IdP client may quote codes or tokens.
    console.error('sign-in callback failed', id, err instanceof Error ? err.message : 'unknown error');
    return fail('LOGIN_FAILED');
  }
});

function safeEqual(a: string, b: string): boolean {
  const x = Buffer.from(a);
  const y = Buffer.from(b);
  return x.length === y.length && timingSafeEqual(x, y);
}

teacherAuthRoutes.post('/auth/logout', teacherAuth, async (c) => {
  await deleteSession(getDb(), c.get('sessionToken'));
  return c.json({ ok: true });
});

teacherAuthRoutes.get('/me', teacherAuth, (c) => c.json({ teacher: c.get('teacher') }));
