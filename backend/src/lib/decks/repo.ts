import { createHash } from 'node:crypto';
import { execFile } from 'node:child_process';
import { readdir, readFile, realpath } from 'node:fs/promises';
import path from 'node:path';
import { config } from '../../config.js';
import { AppError } from '../../errors.js';
import { SLUG_PATTERN } from './assets.js';
import { DeckError, parseDeck, type RenderedDeck } from './parse.js';

// The deck repository: a git checkout on disk, scanned into rendered decks.
// Rendering is cached per (slug, version). A deck that stops parsing keeps serving its
// last good version, so a typo pushed during a lesson doesn't break running presentations.

export interface DeckSummary {
  slug: string;
  title: string;
  slideCount: number;
  exerciseSlideCount: number;
  version: string;
  /** Set when the current files don't parse; the other fields then describe the last good version (if any). */
  error?: string;
}

export interface DeckListing {
  decks: DeckSummary[];
  syncedAt: string;
  /** HEAD of the checkout; absent outside a git checkout. */
  commit?: string;
}

export interface SyncResult extends DeckListing {
  /** False when there was nothing to pull (not a git checkout). */
  pulled: boolean;
  message?: string;
}

interface Entry {
  /** Version of the files that were last attempted (good or not). */
  attempted: string;
  good?: RenderedDeck;
  error?: string;
}

const GIT_TIMEOUT_MS = 30_000;

function git(args: string[], cwd: string, env?: NodeJS.ProcessEnv): Promise<{ stdout: string; stderr: string }> {
  return new Promise((resolve, reject) => {
    // execFile, never a shell: nothing here is interpreted by /bin/sh.
    execFile('git', args, { cwd, env: { ...process.env, ...env }, timeout: GIT_TIMEOUT_MS, maxBuffer: 4 * 1024 * 1024 }, (err, stdout, stderr) => {
      if (err) reject(Object.assign(err, { stderr: String(stderr) }));
      else resolve({ stdout: String(stdout), stderr: String(stderr) });
    });
  });
}

const sha256 = (...parts: string[]) => {
  const h = createHash('sha256');
  for (const p of parts) h.update(p).update('\0');
  return h.digest('hex');
};

export interface DeckRepoOptions {
  /** Value for GIT_SSH_COMMAND when pulling. */
  sshCommand?: string;
}

export class DeckRepo {
  private entries = new Map<string, Entry>();
  private scannedAt: Date | null = null;
  private queue: Promise<unknown> = Promise.resolve();

  constructor(
    readonly dir: string,
    private readonly options: DeckRepoOptions = {}
  ) {}

  /** Re-scans the folder and lists every deck. */
  async list(): Promise<DeckListing> {
    return this.serial(async () => {
      await this.rescan();
      return this.listing();
    });
  }

  /** `git pull --ff-only` (when the folder is its own git checkout), then re-scan. */
  async sync(): Promise<SyncResult> {
    return this.serial(async () => {
      let pulled = false;
      let message: string | undefined;
      if (await this.isCheckout()) {
        const env = this.options.sshCommand ? { GIT_SSH_COMMAND: this.options.sshCommand } : undefined;
        try {
          await git(['pull', '--ff-only'], this.dir, env);
          pulled = true;
        } catch (err) {
          const e = err as { stderr?: string; killed?: boolean; message: string };
          const detail = e.killed ? 'git pull timed out after 30 s' : (e.stderr || e.message).trim();
          throw new AppError(502, 'SYNC_FAILED', detail);
        }
      } else {
        message = 'Not a git checkout, nothing to pull. Decks were re-read from disk.';
      }
      await this.rescan();
      return { ...(await this.listing()), pulled, ...(message ? { message } : {}) };
    });
  }

  /** The rendered deck (last good version), or null if the slug is unknown or never parsed. */
  async getDeck(slug: string): Promise<RenderedDeck | null> {
    if (!this.scannedAt) await this.serial(() => this.rescan());
    return this.entries.get(slug)?.good ?? null;
  }

  private serial<T>(fn: () => Promise<T>): Promise<T> {
    const run = this.queue.then(fn, fn);
    this.queue = run.catch(() => undefined);
    return run;
  }

  /** Only a checkout rooted exactly at `dir` counts. A deck folder nested inside some other repo (dev fixtures) must never be pulled. */
  private async isCheckout(): Promise<boolean> {
    try {
      const { stdout } = await git(['rev-parse', '--show-toplevel'], this.dir);
      return (await realpath(stdout.trim())) === (await realpath(this.dir));
    } catch {
      return false;
    }
  }

  private async listing(): Promise<DeckListing> {
    const decks = [...this.entries.entries()]
      .sort(([a], [b]) => (a < b ? -1 : 1))
      .map(([slug, e]): DeckSummary => {
        const d = e.good;
        return {
          slug,
          title: d?.title ?? slug,
          slideCount: d?.slides.length ?? 0,
          exerciseSlideCount: d?.slides.filter((s) => s.kind === 'exercise').length ?? 0,
          version: d?.version ?? e.attempted,
          ...(e.error ? { error: e.error } : {}),
        };
      });
    let commit: string | undefined;
    if (await this.isCheckout()) {
      try {
        commit = (await git(['rev-parse', 'HEAD'], this.dir)).stdout.trim() || undefined;
      } catch {
        // repository without commits
      }
    }
    return { decks, syncedAt: (this.scannedAt ?? new Date()).toISOString(), ...(commit ? { commit } : {}) };
  }

  private async readThemes(): Promise<string[]> {
    const dir = path.join(this.dir, 'themes');
    let names: string[];
    try {
      names = (await readdir(dir)).filter((n) => n.endsWith('.css')).sort();
    } catch {
      return [];
    }
    return Promise.all(names.map((n) => readFile(path.join(dir, n), 'utf8')));
  }

  private async rescan(): Promise<void> {
    const themes = await this.readThemes();
    const themesHash = sha256(...themes);
    const inGit = await this.isCheckout();

    let slugs: string[] = [];
    try {
      const dirents = await readdir(path.join(this.dir, 'decks'), { withFileTypes: true });
      slugs = dirents.filter((d) => d.isDirectory() && SLUG_PATTERN.test(d.name)).map((d) => d.name);
    } catch {
      // no decks/ folder: empty list
    }

    const next = new Map<string, Entry>();
    for (const slug of slugs) {
      let markdown: string;
      try {
        markdown = await readFile(path.join(this.dir, 'decks', slug, 'deck.md'), 'utf8');
      } catch {
        continue; // a folder without deck.md is not a deck
      }
      const base = (inGit && (await this.commitFor(slug))) || sha256(markdown);
      // A theme edit must re-render every deck, so the themes are part of the version.
      const version = sha256(base, themesHash).slice(0, 16);

      const prev = this.entries.get(slug);
      if (prev && prev.attempted === version) {
        next.set(slug, prev);
        continue;
      }
      try {
        const good = parseDeck({ slug, markdown, themes, assetBase: `/api/decks/${slug}/assets`, version });
        next.set(slug, { attempted: version, good });
      } catch (err) {
        const error =
          err instanceof DeckError
            ? err.slide
              ? `Slide ${err.slide}: ${err.message}`
              : err.message
            : `Could not render deck: ${(err as Error).message}`;
        next.set(slug, { attempted: version, good: prev?.good, error });
      }
    }
    this.entries = next;
    this.scannedAt = new Date();
  }

  private async commitFor(slug: string): Promise<string | null> {
    try {
      const { stdout } = await git(['log', '-1', '--format=%H', '--', `decks/${slug}`], this.dir);
      return stdout.trim() || null; // empty: not committed yet
    } catch {
      return null;
    }
  }
}

let repo: DeckRepo | null = null;

/** The server's deck repository, created on first use from DECKS_DIR. */
export function getDeckRepo(): DeckRepo {
  if (!repo) {
    const { decksDir, decksGitSshCommand } = config();
    if (!decksDir) throw new Error('DECKS_DIR is not set.');
    repo = new DeckRepo(path.resolve(decksDir), { sshCommand: decksGitSshCommand || undefined });
  }
  return repo;
}

/** For tests: point the singleton at another repo (or null to rebuild from config). */
export function setDeckRepo(next: DeckRepo | null): void {
  repo = next;
}
