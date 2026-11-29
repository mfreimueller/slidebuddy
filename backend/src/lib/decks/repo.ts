import { createHash } from 'node:crypto';
import { execFile } from 'node:child_process';
import { readdir, readFile, realpath } from 'node:fs/promises';
import path from 'node:path';
import { config } from '../../config.js';
import { AppError } from '../../errors.js';
import { SLUG_PATTERN, assetContentType, readDeckAsset, type DeckAsset } from './assets.js';
import { DECK_FILE, assignSlugs, deckFolderOf, frontMatterSlug, skippedDir, type SlugInput } from './discover.js';
import { DeckError, parseDeck, type RenderedDeck } from './parse.js';

// The deck repository: a git checkout on disk, scanned into rendered decks.
// Decks are every folder with a deck.md, at any depth. Rendering is cached per (folder, version). A deck that stops parsing keeps serving its
// last good version, so a typo pushed during a lesson doesn't break running presentations.

export interface DeckSummary {
  slug: string;
  /** Folder of the deck relative to the repository root, e.g. `POS/3xHIF/06_TDD_FIRST`. */
  path: string;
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
  slug: string;
  path: string;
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

/** Like git(), but binary-safe: stdout as a Buffer (for `git show` of images). */
function gitBuffer(args: string[], cwd: string): Promise<Buffer> {
  return new Promise((resolve, reject) => {
    execFile('git', args, { cwd, timeout: GIT_TIMEOUT_MS, maxBuffer: 32 * 1024 * 1024, encoding: 'buffer' }, (err, stdout) => {
      if (err) reject(err);
      else resolve(stdout);
    });
  });
}

/** Path of `rel` below `folder` as git spells it (no leading slash, also for the repo root). */
const gitPath = (folder: string, rel: string) => (folder ? `${folder}/${rel}` : rel);

export const COMMIT_PATTERN = /^[0-9a-f]{40}$/;

const sha256 = (...parts: string[]) => {
  const h = createHash('sha256');
  for (const p of parts) h.update(p).update('\0');
  return h.digest('hex');
};

export interface DeckRepoOptions {
  /** Value for GIT_SSH_COMMAND when pulling. */
  sshCommand?: string;
  /** Folder with the theme CSS files, relative to the repo root. Default: the DECKS_THEMES_DIR config (themes). */
  themesDir?: string;
}

export class DeckRepo {
  /** Every deck folder found, keyed by its path relative to `dir`. */
  private entries = new Map<string, Entry>();
  /** Slug -> path of the decks that are served (invalid and duplicate slugs are not in here). */
  private served = new Map<string, string>();
  /** Slug -> folder of every servable deck at a commit. A commit is immutable, so entries never expire. */
  private folders = new Map<string, Promise<Map<string, string>>>();
  /** Decks rendered at a commit. A commit is immutable, so entries never expire. */
  private pinned = new Map<string, RenderedDeck>();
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

  /** The rendered deck (last good version), or null if the slug is unknown, not served or never parsed. */
  async getDeck(slug: string): Promise<RenderedDeck | null> {
    const entry = await this.servedEntry(slug);
    return entry?.good ?? null;
  }

  /** A file of the deck's folder in the working tree (same path rules as the pinned route); null when not servable. */
  async readAsset(slug: string, rel: string): Promise<DeckAsset | null> {
    const entry = await this.servedEntry(slug);
    return entry ? readDeckAsset(this.dir, entry.path, rel) : null;
  }

  /** Commit of the last change to the deck folder (`git log -1 -- <folder>`); null outside a checkout, for an unknown slug or an uncommitted deck. */
  async currentCommit(slug: string): Promise<string | null> {
    if (!SLUG_PATTERN.test(slug) || !(await this.isCheckout())) return null;
    const entry = await this.servedEntry(slug);
    return entry ? this.commitFor(entry.path) : null;
  }

  /** Whether the deck folder is its own git checkout, i.e. whether decks can be pinned to a commit. */
  pinningAvailable(): Promise<boolean> {
    return this.isCheckout();
  }

  /**
   * The deck as it was at `commit`, rendered from `git show` (deck file and themes), with assets
   * pointing at the pinned asset route. Null for an unknown commit, a deck that did not exist
   * there, a deck that does not parse, or a folder that is not a checkout.
   */
  async getDeckAt(slug: string, commit: string): Promise<RenderedDeck | null> {
    if (!SLUG_PATTERN.test(slug) || !COMMIT_PATTERN.test(commit)) return null;
    const key = `${slug}@${commit}`;
    const hit = this.pinned.get(key);
    if (hit) return hit;
    if (!(await this.isCheckout())) return null;
    try {
      const folder = (await this.foldersAt(commit)).get(slug);
      if (folder === undefined) return null;
      const markdown = (await gitBuffer(['show', `${commit}:${gitPath(folder, DECK_FILE)}`], this.dir)).toString('utf8');
      const listed = (await git(['ls-tree', '--name-only', commit, `${this.themesDir()}/`], this.dir)).stdout
        .split('\n')
        .filter((n) => n.endsWith('.css'))
        .sort();
      const themes = await Promise.all(listed.map(async (n) => (await gitBuffer(['show', `${commit}:${n}`], this.dir)).toString('utf8')));
      const deck = parseDeck({ slug, markdown, themes, assetBase: `/api/decks/${slug}/at/${commit}/assets`, version: sha256(commit, slug).slice(0, 16) });
      this.pinned.set(key, deck);
      return deck;
    } catch {
      return null;
    }
  }

  /** An asset of the deck at `commit` via `git show`; same path rules as the live asset route. */
  async readAssetAt(slug: string, commit: string, rel: string): Promise<DeckAsset | null> {
    const contentType = assetContentType(rel);
    if (!contentType || !SLUG_PATTERN.test(slug) || !COMMIT_PATTERN.test(commit) || !(await this.isCheckout())) return null;
    try {
      const folder = (await this.foldersAt(commit)).get(slug);
      if (folder === undefined) return null;
      return { body: await gitBuffer(['show', `${commit}:${gitPath(folder, rel)}`], this.dir), contentType };
    } catch {
      return null;
    }
  }

  private themesDir(): string {
    return (this.options.themesDir ?? config().decksThemesDir).replace(/^\/+|\/+$/g, '');
  }

  private async servedEntry(slug: string): Promise<Entry | undefined> {
    if (!this.scannedAt) await this.serial(() => this.rescan());
    const p = this.served.get(slug);
    return p === undefined ? undefined : this.entries.get(p);
  }

  /** Slug -> folder of the servable decks at `commit`: the same discovery and slug rules as rescan(), read with git. Cached per commit. */
  private foldersAt(commit: string): Promise<Map<string, string>> {
    let hit = this.folders.get(commit);
    if (!hit) {
      hit = this.loadFolders(commit);
      this.folders.set(commit, hit);
      hit.catch(() => this.folders.delete(commit));
    }
    return hit;
  }

  private async loadFolders(commit: string): Promise<Map<string, string>> {
    const files = (await git(['ls-tree', '-r', '--name-only', '-z', commit], this.dir)).stdout.split('\0');
    const folders = files.map(deckFolderOf).filter((f): f is string => f !== null);
    const inputs: SlugInput[] = new Array(folders.length);
    let next = 0;
    const worker = async () => {
      while (next < folders.length) {
        const i = next++;
        const path = folders[i]!;
        let fmSlug: string | undefined;
        try {
          fmSlug = frontMatterSlug((await gitBuffer(['show', `${commit}:${gitPath(path, DECK_FILE)}`], this.dir)).toString('utf8'));
        } catch {
          // unreadable: falls back to the derived slug
        }
        inputs[i] = { path, fmSlug };
      }
    };
    await Promise.all(Array.from({ length: Math.min(8, folders.length) }, worker));
    return new Map(assignSlugs(inputs).filter((a) => !a.error).map((a) => [a.slug, a.path]));
  }

  /** Every folder (relative, `/`-separated) below `dir` that holds a deck.md, in one walk. Hidden folders and node_modules are skipped. */
  private async findDeckFolders(): Promise<string[]> {
    const found: string[] = [];
    const walk = async (rel: string): Promise<void> => {
      let dirents;
      try {
        dirents = await readdir(path.join(this.dir, rel), { withFileTypes: true });
      } catch {
        return;
      }
      if (dirents.some((d) => d.isFile() && d.name === DECK_FILE)) found.push(rel);
      for (const d of dirents) if (d.isDirectory() && !skippedDir(d.name)) await walk(rel ? `${rel}/${d.name}` : d.name);
    };
    await walk('');
    return found.sort();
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
    const decks = [...this.entries.values()]
      .sort((a, b) => (a.slug === b.slug ? (a.path < b.path ? -1 : 1) : a.slug < b.slug ? -1 : 1))
      .map((e): DeckSummary => {
        const d = e.good;
        const slug = e.slug;
        return {
          slug,
          path: e.path,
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
    const dir = path.join(this.dir, this.themesDir());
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

    const folders = await this.findDeckFolders();
    const sources = await Promise.all(
      folders.map(async (folder) => {
        try {
          return { folder, markdown: await readFile(path.join(this.dir, folder, DECK_FILE), 'utf8') };
        } catch {
          return null; // vanished or unreadable: not a deck
        }
      })
    );
    const decks = sources.filter((x): x is { folder: string; markdown: string } => x !== null);
    const assigned = assignSlugs(decks.map((d) => ({ path: d.folder, fmSlug: frontMatterSlug(d.markdown) })));

    const next = new Map<string, Entry>();
    const served = new Map<string, string>();
    for (const [i, { slug, error: slugError }] of assigned.entries()) {
      const { folder, markdown } = decks[i]!;
      if (slugError) {
        // Never served, not even a previous good version: with two claimants for a slug we must not guess.
        next.set(folder, { slug, path: folder, attempted: sha256(markdown, slugError), error: slugError });
        continue;
      }
      const base = (inGit && (await this.commitFor(folder))) || sha256(markdown);
      // A theme edit must re-render every deck, so the themes are part of the version; the slug is part of the asset URLs.
      const version = sha256(base, themesHash, slug).slice(0, 16);
      served.set(slug, folder);

      const prev = this.entries.get(folder);
      if (prev && prev.attempted === version) {
        next.set(folder, prev);
        continue;
      }
      try {
        const good = parseDeck({ slug, markdown, themes, assetBase: `/api/decks/${slug}/assets`, version });
        next.set(folder, { slug, path: folder, attempted: version, good });
      } catch (err) {
        const error =
          err instanceof DeckError
            ? err.slide
              ? `Slide ${err.slide}: ${err.message}`
              : err.message
            : `Could not render deck: ${(err as Error).message}`;
        next.set(folder, { slug, path: folder, attempted: version, good: prev?.slug === slug ? prev.good : undefined, error });
      }
    }
    this.served = served;
    this.entries = next;
    this.scannedAt = new Date();
  }

  private async commitFor(folder: string): Promise<string | null> {
    try {
      const { stdout } = await git(['log', '-1', '--format=%H', '--', folder || '.'], this.dir);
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
    const { decksDir, decksGitSshCommand, decksThemesDir } = config();
    if (!decksDir) throw new Error('DECKS_DIR is not set.');
    repo = new DeckRepo(path.resolve(decksDir), { sshCommand: decksGitSshCommand || undefined, themesDir: decksThemesDir });
  }
  return repo;
}

/** For tests: point the singleton at another repo (or null to rebuild from config). */
export function setDeckRepo(next: DeckRepo | null): void {
  repo = next;
}
