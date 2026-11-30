import path from 'node:path';
import { CliError, clean } from './util.mjs';
import { checkSlug } from './paths.mjs';

export class ApiError extends Error {
  constructor(status, code, message, body) {
    super(message);
    this.status = status;
    this.code = code;
    this.body = body;
  }
}

const DECKS = '/api/teacher/decks'; // no trailing slash: agent tokens get 403 for `/api/teacher/decks/`
const MAX_BODY = 40 * 1024 * 1024;

/** Every HTTP call of the CLI. The token goes only to `url`; redirects are never followed. */
export class Api {
  constructor({ url, token, fetchImpl = globalThis.fetch, timeoutMs = 60_000 }) {
    this.url = url;
    this.token = token;
    this.fetch = fetchImpl;
    this.timeoutMs = timeoutMs;
  }

  #redact(text) {
    return this.token ? String(text).split(this.token).join('***') : String(text);
  }

  async #send(method, apiPath, { json, form, auth = true } = {}) {
    const headers = { Accept: 'application/json' };
    if (auth) headers.Authorization = `Bearer ${this.token}`;
    let body;
    if (json !== undefined) {
      headers['Content-Type'] = 'application/json';
      body = JSON.stringify(json);
    } else if (form) body = form;
    let res;
    try {
      res = await this.fetch(this.url + apiPath, { method, headers, body, redirect: 'error', signal: AbortSignal.timeout(this.timeoutMs) });
    } catch (err) {
      const why = String(err?.cause?.message ?? err?.cause?.code ?? err?.message ?? err);
      if (/redirect/i.test(why)) throw new CliError('The server answered with a redirect; redirects are not followed. Check the URL.');
      if (err?.name === 'TimeoutError') throw new CliError('The server did not answer in time.');
      throw new CliError(`Cannot reach ${this.url}: ${this.#redact(clean(why, 120))}`);
    }
    const buf = Buffer.from(await res.arrayBuffer());
    if (buf.length > MAX_BODY) throw new CliError('The server response is too large.');
    return { res, buf };
  }

  async #json(method, apiPath, opts) {
    const { res, buf } = await this.#send(method, apiPath, opts);
    const text = buf.toString('utf8');
    let data;
    try {
      data = text ? JSON.parse(text) : null;
    } catch {
      data = null;
    }
    if (!res.ok) {
      const code = typeof data?.error === 'string' ? data.error : `HTTP_${res.status}`;
      const message = this.#redact(clean(data?.message ?? `HTTP ${res.status}`));
      throw new ApiError(res.status, code, message, data);
    }
    return data;
  }

  async listDecks() {
    const data = await this.#json('GET', DECKS);
    if (!data || !Array.isArray(data.decks)) throw new CliError('Unexpected answer from the server.');
    return data.decks;
  }

  createDeck({ title, folder }) {
    return this.#json('POST', DECKS, { json: folder === undefined ? { title } : { title, folder } });
  }

  getSource(slug) {
    return this.#json('GET', `${DECKS}/${checkSlug(slug)}/source`);
  }

  render(slug, markdown, slide) {
    return this.#json('POST', `${DECKS}/${checkSlug(slug)}/render`, { json: { markdown, slide } });
  }

  putSource(slug, markdown, revision) {
    return this.#json('PUT', `${DECKS}/${checkSlug(slug)}/source`, { json: { markdown, revision } });
  }

  uploadAsset(slug, assetPath, bytes) {
    const form = new FormData();
    form.set('file', new Blob([bytes]), path.posix.basename(assetPath));
    form.set('path', assetPath);
    return this.#json('POST', `${DECKS}/${checkSlug(slug)}/assets`, { form });
  }

  /** Images are public (`/api/decks/<slug>/assets/<path>`): the token is not sent. */
  async downloadAsset(slug, assetPath) {
    const enc = assetPath.split('/').map(encodeURIComponent).join('/');
    const { res, buf } = await this.#send('GET', `/api/decks/${checkSlug(slug)}/assets/${enc}`, { auth: false });
    if (!res.ok) throw new CliError(`Cannot download image ${assetPath} (HTTP ${res.status}).`);
    return buf;
  }
}
