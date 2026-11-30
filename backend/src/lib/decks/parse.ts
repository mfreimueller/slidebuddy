import { createHash } from 'node:crypto';
import { Marp } from '@marp-team/marp-core/full';
import { exerciseSchema, type Exercise } from '../exercises.js';

// Pure deck pipeline: Marp markdown in, per-slide HTML and validated exercises out.
// No file system and no DB, so it is trivial to test and safe to cache by (slug, version).

export type SlideKind = 'slide' | 'exercise' | 'dashboard';

export interface Slide {
  /** 1-based, counts the auto-inserted dashboard slides. */
  index: number;
  kind: SlideKind;
  /** Empty for dashboard slides: they have no markdown, the viewer draws them. */
  html: string;
  /** Solutions are still included here; callers must strip them before students see them. */
  exercises: Exercise[];
}

export interface RenderedDeck {
  slug: string;
  title: string;
  version: string;
  css: string;
  slides: Slide[];
}

export interface ParseDeckInput {
  slug: string;
  markdown: string;
  /** Contents of the theme CSS files; each starts with a theme-name comment (`@theme name`). */
  themes: string[];
  /** Prefix for relative asset URLs, e.g. `/api/decks/<slug>/assets`. */
  assetBase: string;
  version: string;
  /**
   * Strict mode for writes (saving, importing, the editor preview): a slide with more exercises than
   * this is a DeckError. Reading stays lenient (omit it), so old snapshots with several still render.
   */
  maxExercisesPerSlide?: number;
}

/** A deck that can't be turned into slides. The message is shown to the teacher as is. */
export class DeckError extends Error {
  constructor(
    message: string,
    /** Slide number as the author sees it in the editor (before dashboards are inserted). */
    public readonly slide?: number
  ) {
    super(message);
  }
}

const EXERCISE_FENCE = 'exercise';
const MARKER = /data-exercise="(\d+)"/g;

/** Stable JSON: object keys sorted, so the exercise id doesn't depend on key order. */
function canonicalJson(value: unknown): string {
  if (Array.isArray(value)) return `[${value.map(canonicalJson).join(',')}]`;
  if (value && typeof value === 'object') {
    const entries = Object.entries(value as Record<string, unknown>)
      .filter(([, v]) => v !== undefined)
      .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0));
    return `{${entries.map(([k, v]) => `${JSON.stringify(k)}:${canonicalJson(v)}`).join(',')}}`;
  }
  return JSON.stringify(value);
}

// Deterministic (unlike newExerciseId) so answers keep pointing at the same exercise when the
// deck is re-parsed after a sync or an unrelated edit.
function exerciseId(slug: string, slideOrdinal: number, k: number, canonical: string): string {
  return createHash('sha256').update(`${slug}:${slideOrdinal}:${k}:${canonical}`).digest('hex').slice(0, 12);
}

function createMarp(themes: string[]): Marp {
  // html:true so decks can use <div class="highlight-box">. Decks come from the teachers' own
  // repository, which is the trust boundary.
  const marp = new Marp({ html: true, script: false });
  for (const css of themes) {
    try {
      marp.themeSet.add(css);
    } catch (e) {
      throw new DeckError(`Invalid theme CSS: ${e instanceof Error ? e.message : String(e)}`);
    }
  }
  return marp;
}

/** Replaces each ```exercise fence by a mount point and remembers the raw JSON for later. */
function installExerciseFence(marp: Marp, blocks: string[]): void {
  // marp-core ships no markdown-it typings, so the rule signature is spelled out here.
  type Token = { info: string; content: string };
  type Renderer = { renderToken(tokens: Token[], idx: number, options: unknown): string };
  type FenceRule = (tokens: Token[], idx: number, options: unknown, env: unknown, self: Renderer) => string;
  const rules = marp.markdown.renderer.rules as { fence?: FenceRule };
  const fallback = rules.fence;
  const rule: FenceRule = (tokens, idx, options, env, self) => {
    const token = tokens[idx]!;
    if (token.info.trim() !== EXERCISE_FENCE) {
      return fallback ? fallback(tokens, idx, options, env, self) : self.renderToken(tokens, idx, options);
    }
    // The global sequence number is renumbered per slide once the slides are split.
    blocks.push(token.content);
    return `<div data-exercise="${blocks.length - 1}"></div>\n`;
  };
  rules.fence = rule;
}

function frontMatterTitle(markdown: string): string | null {
  const fm = /^---\r?\n([\s\S]*?)\r?\n---/.exec(markdown);
  const line = fm?.[1]?.match(/^title:\s*(.+)$/m);
  if (!line?.[1]) return null;
  return line[1].trim().replace(/^(["'])(.*)\1$/, '$2');
}

function firstHeadingTitle(slideHtml: string[]): string | null {
  for (const html of slideHtml) {
    const m = /<h[1-6][^>]*>([\s\S]*?)<\/h[1-6]>/.exec(html);
    if (m?.[1]) return m[1].replace(/<[^>]+>/g, '').trim() || null;
  }
  return null;
}

const ABSOLUTE = /^([a-z][a-z0-9+.-]*:|\/|#)/i;

function rewriteUrl(url: string, assetBase: string): string {
  if (url === '' || ABSOLUTE.test(url)) return url;
  return `${assetBase}/${url.replace(/^\.\//, '')}`;
}

/** Relative src="…" and url(…) point into the deck folder; make them hit the asset route. */
function rewriteAssets(html: string, assetBase: string): string {
  return html
    .replace(
      /(\ssrc=)(["'])(.*?)\2/g,
      (_m, attr: string, q: string, url: string) => `${attr}${q}${rewriteUrl(url, assetBase)}${q}`
    )
    .replace(
      /url\(\s*(&quot;|"|')?(.*?)\1?\s*\)/g,
      (_m, q: string | undefined, url: string) => `url(${q ?? ''}${rewriteUrl(url, assetBase)}${q ?? ''})`
    );
}

function validateBlock(slug: string, slideOrdinal: number, k: number, raw: string): Exercise {
  const where = `Slide ${slideOrdinal}, exercise ${k + 1}`;
  let json: unknown;
  try {
    json = JSON.parse(raw);
  } catch (e) {
    throw new DeckError(`${where}: invalid JSON (${e instanceof Error ? e.message : String(e)})`, slideOrdinal);
  }
  const parsed = exerciseSchema.safeParse(json);
  if (!parsed.success) {
    const reason = parsed.error.issues.map((i) => `${i.path.join('.') || '(root)'}: ${i.message}`).join('; ');
    throw new DeckError(`${where}: ${reason}`, slideOrdinal);
  }
  return { ...parsed.data, id: exerciseId(slug, slideOrdinal, k, canonicalJson(parsed.data)) };
}

export function parseDeck(input: ParseDeckInput): RenderedDeck {
  const { slug, markdown, themes, assetBase, version, maxExercisesPerSlide } = input;
  const marp = createMarp(themes);
  const blocks: string[] = [];
  installExerciseFence(marp, blocks);

  let rendered;
  try {
    rendered = marp.render(markdown, { htmlAsArray: true });
  } catch (e) {
    throw new DeckError(`Could not render deck: ${e instanceof Error ? e.message : String(e)}`);
  }

  const slides: Slide[] = [];
  const allHtml: string[] = [];
  rendered.html.forEach((rawHtml, i) => {
    const ordinal = i + 1;
    const exercises: Exercise[] = [];
    if (maxExercisesPerSlide !== undefined) {
      const found = rawHtml.match(MARKER)?.length ?? 0;
      if (found > maxExercisesPerSlide) {
        throw new DeckError(`Slide ${ordinal}: only one exercise per slide (found ${found}).`, ordinal);
      }
    }
    const html = rewriteAssets(
      rawHtml.replace(MARKER, (_m, n: string) => {
        const k = exercises.length;
        exercises.push(validateBlock(slug, ordinal, k, blocks[Number(n)] ?? ''));
        return `data-exercise="${k}"`;
      }),
      assetBase
    );
    allHtml.push(html);
    const kind: SlideKind = exercises.length > 0 ? 'exercise' : 'slide';
    slides.push({ index: 0, kind, html, exercises });
    // The dashboard follows its exercise slide directly.
    if (kind === 'exercise') slides.push({ index: 0, kind: 'dashboard', html: '', exercises: [] });
  });
  slides.forEach((s, i) => (s.index = i + 1));

  if (slides.length === 0) throw new DeckError('The deck has no slides');

  return {
    slug,
    title: frontMatterTitle(markdown) ?? firstHeadingTitle(allHtml) ?? slug,
    version,
    css: rendered.css,
    slides,
  };
}
