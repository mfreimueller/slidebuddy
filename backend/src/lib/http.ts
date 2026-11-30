import { BlockList, isIP } from 'node:net';
import type { Context } from 'hono';
import { bodyLimit } from 'hono/body-limit';
import type { ZodType } from 'zod';
import { config } from '../config.js';
import { AppError } from '../errors.js';

export async function parseJson<T>(c: Context, schema: ZodType<T, unknown>): Promise<T> {
  let raw: unknown;
  try {
    raw = await c.req.json();
  } catch {
    throw new AppError(400, 'VALIDATION', 'Request body must be valid JSON.');
  }
  const result = schema.safeParse(raw);
  if (!result.success) {
    const first = result.error.issues[0];
    const where = first?.path.join('.') || 'body';
    throw new AppError(400, 'VALIDATION', `${where}: ${first?.message ?? 'invalid'}`);
  }
  return result.data;
}

const PRIVATE_V4: [string, number][] = [['127.0.0.0', 8], ['10.0.0.0', 8], ['172.16.0.0', 12], ['192.168.0.0', 16], ['169.254.0.0', 16]];
const PRIVATE_V6: [string, number][] = [['fc00::', 7], ['fe80::', 10]];

/** An IP literal in canonical form (IPv4-mapped IPv6 becomes IPv4), without port or brackets; null for anything else. */
function canonicalIp(raw: string): string | null {
  let s = raw.trim();
  const bracketed = /^\[([^\]]+)\](?::\d{1,5})?$/.exec(s);
  s = bracketed ? bracketed[1]! : (/^(\d{1,3}(?:\.\d{1,3}){3}):\d{1,5}$/.exec(s)?.[1] ?? s);
  const family = isIP(s);
  if (family === 4) return s;
  if (family !== 6 || s.includes('%')) return null;
  const host = new URL(`http://[${s}]`).hostname.slice(1, -1);
  const mapped = /^::ffff:([0-9a-f]{1,4}):([0-9a-f]{1,4})$/.exec(host);
  if (!mapped) return host;
  const [hi, lo] = [parseInt(mapped[1]!, 16), parseInt(mapped[2]!, 16)];
  return `${hi >> 8}.${hi & 255}.${lo >> 8}.${lo & 255}`;
}

let trustedCache: { key: string; list: BlockList } | undefined;
function trustedList(extra: readonly string[]): BlockList {
  const key = extra.join(',');
  if (trustedCache?.key === key) return trustedCache.list;
  const list = new BlockList();
  for (const [net, bits] of PRIVATE_V4) list.addSubnet(net, bits, 'ipv4');
  list.addAddress('::1', 'ipv6');
  for (const [net, bits] of PRIVATE_V6) list.addSubnet(net, bits, 'ipv6');
  for (const entry of extra) {
    const ip = canonicalIp(entry);
    if (ip) list.addAddress(ip, isIP(ip) === 4 ? 'ipv4' : 'ipv6');
  }
  trustedCache = { key, list };
  return list;
}

/** IPv4 as is; IPv6 by its /64, as one subscriber usually gets a whole /64. */
function addressKey(ip: string): string {
  if (isIP(ip) === 4) return ip;
  const [head, tail] = ip.split('::');
  const groups = head!.split(':').filter(Boolean);
  const rest = tail === undefined ? [] : tail.split(':').filter(Boolean);
  const full = tail === undefined ? groups : [...groups, ...Array<string>(8 - groups.length - rest.length).fill('0'), ...rest];
  return `${full.slice(0, 4).join(':')}::/64`;
}

/**
 * The right-most X-Forwarded-For entry that is not a trusted proxy (private ranges and `trusted`). Everything left of
 * it is written by the client. A non-IP entry ends the search; nothing usable gives 'unknown'.
 */
export function clientAddress(header: string | undefined, trusted: readonly string[]): string {
  const list = trustedList(trusted);
  const entries = (header ?? '').split(',');
  for (let i = entries.length - 1; i >= 0; i--) {
    const ip = canonicalIp(entries[i]!);
    if (!ip) return 'unknown';
    if (!list.check(ip, isIP(ip) === 4 ? 'ipv4' : 'ipv6')) return addressKey(ip);
  }
  return 'unknown';
}

export const clientIp = (c: Context): string => clientAddress(c.req.header('x-forwarded-for'), config().trustedProxies);

/** Refuses a body above `maxSize` bytes with 413, by Content-Length or, without one, while the stream is read. */
export const limitBody = (maxSize: number) =>
  bodyLimit({
    maxSize,
    onError: () => {
      throw new AppError(413, 'PAYLOAD_TOO_LARGE', 'The request is too large.');
    },
  });

export function parseId(raw: string | undefined): number {
  const n = Number(raw);
  if (!Number.isInteger(n) || n <= 0) throw new AppError(404, 'NOT_FOUND', 'Not found.');
  return n;
}

/**
 * Headers for uploaded files, which are served from the API origin: never sniffed, and an SVG opened directly runs in a
 * sandbox (no scripts, no same-origin access). As an <img> it is inert anyway.
 */
export const safeHeaders = (contentType: string): Record<string, string> => ({
  'X-Content-Type-Options': 'nosniff',
  ...(contentType === 'image/svg+xml' ? { 'Content-Security-Policy': 'sandbox' } : {}),
});
