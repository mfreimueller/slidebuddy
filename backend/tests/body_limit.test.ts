import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { app } from '../src/app.js';
import { MAX_ASSET_BYTES } from '../src/lib/decks/store.js';
import { ownDecks, seedDeck } from './deck_fixtures.js';
import { signedInTeacher, useTestDb, type TestTeacher } from './helpers.js';

const t = useTestDb();
const KB = 1024;
const MB = 1024 * KB;
const ORIGIN = 'http://localhost:5173';
const BASE = '/api/teacher/decks';
const PNG = Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), Buffer.from('pngdata')]);
const DECK = '---\nmarp: true\ntitle: Limits\n---\n\n# A\n';

let savedOrigins: string | undefined;
let teacher: TestTeacher;
beforeAll(async () => {
  savedOrigins = process.env.ALLOWED_ORIGINS;
  process.env.ALLOWED_ORIGINS = ORIGIN;
  teacher = await signedInTeacher(t.current().db, 'limits@example.org', 'Lim');
  await ownDecks(teacher);
  await seedDeck('lim', DECK);
});
afterAll(() => {
  if (savedOrigins === undefined) delete process.env.ALLOWED_ORIGINS;
  else process.env.ALLOWED_ORIGINS = savedOrigins;
});

/** A JSON object of exactly `size` bytes: the payload plus trailing spaces. */
const jsonOfSize = (payload: object, size: number) => {
  const s = JSON.stringify(payload);
  return s + ' '.repeat(size - Buffer.byteLength(s));
};
/** A body without Content-Length: the request is a stream of 16 KB chunks. */
const streamed = (body: string | Uint8Array, headers: Record<string, string> = {}, method = 'POST', path = '/api/student/lookup'): Promise<Response> => {
  const bytes = typeof body === 'string' ? new TextEncoder().encode(body) : body;
  let at = 0;
  const stream = new ReadableStream<Uint8Array>({
    pull(ctrl) {
      if (at >= bytes.length) return ctrl.close();
      ctrl.enqueue(bytes.subarray(at, at + 16 * KB));
      at += 16 * KB;
    },
  });
  return Promise.resolve(app.request(path, { method, headers, body: stream, duplex: 'half' } as RequestInit));
};
const post = (path: string, body: string, headers: Record<string, string> = {}) =>
  app.request(path, { method: 'POST', headers: { 'Content-Type': 'application/json', ...headers }, body });
const lookup = (size: number, headers: Record<string, string> = {}) => post('/api/student/lookup', jsonOfSize({ code: 'ZZZZZZ' }, size), headers);
const auth = () => ({ Authorization: `Bearer ${teacher.token}` });
const upload = (bytes: Buffer, headers: Record<string, string> = auth()) => {
  const form = new FormData();
  form.append('file', new File([new Uint8Array(bytes)], 'a.png'));
  return app.request(`${BASE}/lim/assets`, { method: 'POST', headers, body: form });
};
const errorOf = async (res: Response) => ((await res.json()) as { error: string }).error;

describe('default limit: 64 KB on /api/*', () => {
  it('lets a body of exactly 64 KB through and refuses one byte more', async () => {
    const ok = await lookup(64 * KB);
    expect(ok.status).toBe(404);
    expect(await errorOf(ok)).toBe('CODE_NOT_FOUND');
    const big = await lookup(64 * KB + 1);
    expect(big.status).toBe(413);
    expect(await big.json()).toEqual({ error: 'PAYLOAD_TOO_LARGE', message: expect.any(String) });
  });

  it('answers 413 with the CORS headers of the allowed origin', async () => {
    const res = await lookup(64 * KB + 1, { Origin: ORIGIN });
    expect(res.status).toBe(413);
    expect(res.headers.get('access-control-allow-origin')).toBe(ORIGIN);
  });

  it('counts a streamed body without Content-Length', async () => {
    const json = { 'Content-Type': 'application/json' };
    const ok = await streamed(jsonOfSize({ code: 'ZZZZZZ' }, 64 * KB), json);
    expect(ok.status).toBe(404);
    const big = await streamed(jsonOfSize({ code: 'ZZZZZZ' }, 64 * KB + 1), json);
    expect(big.status).toBe(413);
    expect(await errorOf(big)).toBe('PAYLOAD_TOO_LARGE');
    expect((await streamed(jsonOfSize({ code: 'ZZZZZZ' }, 10 * MB), json)).status).toBe(413);
  });

  it('refuses by a declared Content-Length without reading the body', async () => {
    const big = await post('/api/student/lookup', jsonOfSize({ code: 'ZZZZZZ' }, 100 * KB), { 'Content-Length': String(100 * KB) });
    expect(big.status).toBe(413);
    // A Content-Length below the real size is not testable here: Hono trusts the header, and Node's HTTP parser
    // (not app.request) is what cuts a real connection off at the declared length.
  });

  it('applies to the other routes too', async () => {
    expect((await post('/api/teacher/login', jsonOfSize({ email: 'a@example.org' }, 65 * KB))).status).toBe(413);
    expect((await teacher.call('POST', '/api/teacher/presentations', { deck: 'x'.repeat(65 * KB) })).status).toBe(413);
  });
});

describe('deck routes: larger limits only after sign-in', () => {
  it('refuses unauthenticated big bodies with 401 without reading them', async () => {
    const big = jsonOfSize({ markdown: 'x', revision: 0 }, 3 * MB);
    for (const [method, path] of [['PUT', 'source'], ['POST', 'render']] as const) {
      const res = await app.request(`${BASE}/lim/${path}`, { method, headers: { 'Content-Type': 'application/json' }, body: big });
      expect(res.status, path).toBe(401);
      expect((await streamed(big, { 'Content-Type': 'application/json' }, method, `${BASE}/lim/${path}`)).status, `${path} streamed`).toBe(401);
    }
    expect((await upload(Buffer.alloc(17 * MB), {})).status).toBe(401);
  });

  it('saves and renders a deck between 64 KB and the limit', async () => {
    const source = (await (await teacher.call('GET', `${BASE}/lim/source`)).json()) as { revision: number };
    const markdown = DECK + '\n' + 'text '.repeat(40 * KB);
    const saved = await teacher.call('PUT', `${BASE}/lim/source`, { markdown, revision: source.revision });
    expect(saved.status).toBe(200);
    expect((await teacher.call('POST', `${BASE}/lim/render`, { markdown, slide: 1 })).status).toBe(200);
  });

  it('limits source and render to 2 MB; the 1 MB deck limit keeps its own answer', async () => {
    for (const [method, path] of [['PUT', 'source'], ['POST', 'render']] as const) {
      const payload = { markdown: DECK, revision: 0, slide: 1 };
      const atLimit = await app.request(`${BASE}/lim/${path}`, {
        method,
        headers: { ...auth(), 'Content-Type': 'application/json' },
        body: jsonOfSize(payload, 2 * MB),
      });
      expect(atLimit.status, `${path} at limit`).not.toBe(413);
      const over = await app.request(`${BASE}/lim/${path}`, {
        method,
        headers: { ...auth(), 'Content-Type': 'application/json' },
        body: jsonOfSize(payload, 2 * MB + 1),
      });
      expect(over.status, `${path} over`).toBe(413);
      expect(await errorOf(over)).toBe('PAYLOAD_TOO_LARGE');
      const streamedOver = await streamed(jsonOfSize(payload, 2 * MB + 1), { ...auth(), 'Content-Type': 'application/json' }, method, `${BASE}/lim/${path}`);
      expect(streamedOver.status, `${path} streamed`).toBe(413);
    }
    const big = DECK + 'x'.repeat(MB);
    const res = await teacher.call('PUT', `${BASE}/lim/source`, { markdown: big, revision: 1 });
    expect(res.status).toBe(413);
    expect(await res.json()).toMatchObject({ error: 'PAYLOAD_TOO_LARGE', message: 'The deck is larger than 1 MB.' });
  });

  it('keeps CORS headers on a deck 413', async () => {
    const res = await app.request(`${BASE}/lim/source`, {
      method: 'PUT',
      headers: { ...auth(), 'Content-Type': 'application/json', Origin: ORIGIN },
      body: jsonOfSize({ markdown: DECK, revision: 0 }, 2 * MB + 1),
    });
    expect(res.status).toBe(413);
    expect(res.headers.get('access-control-allow-origin')).toBe(ORIGIN);
  });

  it('uploads an image above 64 KB; 15 MB keeps ASSET_TOO_LARGE, 16 MB is refused earlier', async () => {
    const ok = await upload(Buffer.concat([PNG, Buffer.alloc(100 * KB)]));
    expect(ok.status).toBe(201);
    const tooBig = await upload(Buffer.concat([PNG, Buffer.alloc(MAX_ASSET_BYTES)]));
    expect(tooBig.status).toBe(413);
    expect(await errorOf(tooBig)).toBe('ASSET_TOO_LARGE');
    const huge = await upload(Buffer.alloc(16 * MB + 1));
    expect(huge.status).toBe(413);
    expect(await errorOf(huge)).toBe('PAYLOAD_TOO_LARGE');
  });
});
