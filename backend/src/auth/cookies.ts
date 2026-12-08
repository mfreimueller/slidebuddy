import type { Context } from 'hono';
import { deleteCookie, getCookie, setCookie } from 'hono/cookie';
import { config } from '../config.js';

// Teacher sessions are bearer tokens, so the only cookie is the short-lived one for the redirect round trip.
// Lax, not Strict: the IdP sends the browser back with a cross-site navigation, and Strict would not send it.
// Limited to the auth routes so nothing else ever sees it.
const FLOW_PATH = '/api/teacher/auth';
const FLOW_MAX_AGE_S = 10 * 60;

const flowCookieName = (id: string) => `slidebuddy_flow_${id}`;
const secure = () => config().publicTeacherUrl.startsWith('https://');

export interface FlowState {
  state: string;
  stash: string | null;
}

export function setFlowCookie(c: Context, providerId: string, flow: FlowState): void {
  setCookie(c, flowCookieName(providerId), Buffer.from(JSON.stringify(flow)).toString('base64url'), {
    httpOnly: true,
    secure: secure(),
    sameSite: 'Lax',
    path: FLOW_PATH,
    maxAge: FLOW_MAX_AGE_S,
  });
}

// One use: reading clears it, so a replayed callback has nothing to match.
export function takeFlowCookie(c: Context, providerId: string): FlowState | null {
  const raw = getCookie(c, flowCookieName(providerId));
  deleteCookie(c, flowCookieName(providerId), { path: FLOW_PATH, secure: secure() });
  if (!raw) return null;
  try {
    const v = JSON.parse(Buffer.from(raw, 'base64url').toString()) as Partial<FlowState>;
    return typeof v.state === 'string' ? { state: v.state, stash: typeof v.stash === 'string' ? v.stash : null } : null;
  } catch {
    return null;
  }
}
