import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { CliError, atomicWrite } from './util.mjs';

const LOCAL_HOSTS = new Set(['localhost', '127.0.0.1', '[::1]']);

/** `https://host[/prefix]` (http only for localhost), without trailing slash, query, fragment or credentials. */
export function normaliseUrl(input) {
  let u;
  try {
    u = new URL(String(input).trim());
  } catch {
    throw new CliError(`Not a valid URL: ${JSON.stringify(String(input).slice(0, 100))}`);
  }
  const local = LOCAL_HOSTS.has(u.hostname);
  if (u.protocol !== 'https:' && !(u.protocol === 'http:' && local)) {
    throw new CliError('The server URL must use https (http is only allowed for localhost).');
  }
  if (u.username || u.password) throw new CliError('The server URL must not contain credentials.');
  if (u.search || u.hash) throw new CliError('The server URL must not contain a query or fragment.');
  return u.origin + u.pathname.replace(/\/+$/, '');
}

export function configPath(env = process.env) {
  const base = env.XDG_CONFIG_HOME && path.isAbsolute(env.XDG_CONFIG_HOME) ? env.XDG_CONFIG_HOME : path.join(env.HOME || os.homedir(), '.config');
  return path.join(base, 'slidebuddy', 'config.json');
}

export function checkToken(token) {
  if (typeof token !== 'string' || !/^[\x21-\x7e]{8,512}$/.test(token)) throw new CliError('That does not look like a token.');
  return token;
}

export function writeConfig(env, { url, token }) {
  const file = configPath(env);
  const dir = path.dirname(file);
  fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
  fs.chmodSync(dir, 0o700);
  atomicWrite(file, JSON.stringify({ url, token }) + '\n', 0o600);
}

export function readConfig(env) {
  const file = configPath(env);
  let raw;
  try {
    const st = fs.statSync(file);
    if (st.mode & 0o077) fs.chmodSync(file, 0o600);
    raw = fs.readFileSync(file, 'utf8');
  } catch (err) {
    if (err.code === 'ENOENT') return null;
    throw new CliError(`Cannot read the config file (${err.code ?? 'error'}).`);
  }
  try {
    const c = JSON.parse(raw);
    if (typeof c.url !== 'string' || typeof c.token !== 'string') throw new Error();
    return { url: normaliseUrl(c.url), token: c.token };
  } catch (err) {
    if (err instanceof CliError) throw err;
    throw new CliError('The config file is damaged; run `slidebuddy login` again.');
  }
}

/** URL and token from SLIDEBUDDY_URL / SLIDEBUDDY_TOKEN or the config. A stored token is only used for the stored URL. */
export function resolveCredentials(env) {
  const cfg = readConfig(env);
  const envUrl = env.SLIDEBUDDY_URL ? normaliseUrl(env.SLIDEBUDDY_URL) : null;
  const envToken = env.SLIDEBUDDY_TOKEN ? env.SLIDEBUDDY_TOKEN.trim() : null;
  const token = envToken ?? cfg?.token ?? null;
  if (!token) throw new CliError('Not logged in. Run `slidebuddy login <https://domain>` or set SLIDEBUDDY_TOKEN.');
  if (!envToken && envUrl && envUrl !== cfg.url) {
    throw new CliError(`SLIDEBUDDY_URL (${envUrl}) differs from the stored login (${cfg.url}). The stored token is only sent to its own server.`);
  }
  const url = envUrl ?? cfg?.url;
  if (!url) throw new CliError('No server URL. Run `slidebuddy login <https://domain>` or set SLIDEBUDDY_URL.');
  return { url, token: checkToken(token) };
}
