import type { MiddlewareHandler } from 'hono';

/**
 * Set on every response, errors and preflights included: nothing the API sends is ever sniffed into another type,
 * and no URL of it (it carries ids and codes) is passed on as a Referer.
 */
export const securityHeaders: MiddlewareHandler = async (c, next) => {
  await next();
  c.res.headers.set('X-Content-Type-Options', 'nosniff');
  c.res.headers.set('Referrer-Policy', 'no-referrer');
};
