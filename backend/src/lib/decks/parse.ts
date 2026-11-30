import { createHash } from 'node:crypto';
import { Marp } from '@marp-team/marp-core/full';
import { exerciseSchema, type Exercise } from '../exercises.js';
import { HTML_ALLOWLIST, safeDeckCss, sanitizeStyleAttributes } from './html_policy.js';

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

function createMarp(themes: string[], permissive = false): Marp {
  // Raw HTML in a deck (<div class="highlight-box">) goes through an allowlist: a deck is written by teachers and by
  // agent tokens, and the slides end up in the page via {@html} (html_policy.ts). `permissive` is for the audit only.
  const marp = new Marp({ html: permissive ? true : HTML_ALLOWLIST, script: false });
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
      sanitizeStyleAttributes(rawHtml).replace(MARKER, (_m, n: string) => {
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
    css: safeDeckCss(rendered.css),
    slides,
  };
}

export interface HtmlFinding {
  /** Slide number as the author sees it (before dashboards are inserted). */
  slide: number;
  kind: 'element' | 'attribute';
  /** `<tag>` or `<tag attr>`. */
  name: string;
  /** For an attribute: its value as written. */
  value?: string;
  count: number;
}

const TAG = /<([a-z][a-z0-9-]*)((?:\s+[^\s=<>/]+(?:\s*=\s*(?:"[^"]*"|'[^']*'|[^\s>"']*))?)*)\s*\/?>/gi;
const ATTR = /([^\s=<>/]+)(?:\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s>"']*)))?/g;

/** Opening tags and their attributes (`tag` and `tag attr=value`), counted. Entities in values are left as they are. */
function tagCounts(html: string): Map<string, { count: number; value?: string; kind: 'element' | 'attribute'; name: string }> {
  const out = new Map<string, { count: number; value?: string; kind: 'element' | 'attribute'; name: string }>();
  const add = (key: string, kind: 'element' | 'attribute', name: string, value?: string) => {
    const e = out.get(key);
    if (e) e.count++;
    else out.set(key, { count: 1, kind, name, value });
  };
  for (const m of html.matchAll(TAG)) {
    const tag = m[1]!.toLowerCase();
    add(`<${tag}>`, 'element', `<${tag}>`);
    for (const a of (m[2] ?? '').matchAll(ATTR)) {
      const value = a[2] ?? a[3] ?? a[4] ?? '';
      // Marp rewrites some values itself (URLs are re-escaped), so compare them as text with `&amp;` folded.
      add(`<${tag} ${a[1]!.toLowerCase()}=${value.replace(/&amp;/g, '&')}>`, 'attribute', `<${tag} ${a[1]!.toLowerCase()}>`, value);
    }
  }
  return out;
}

/**
 * The raw HTML in a deck that the allowlist drops or changes, per slide: the deck is rendered once with everything
 * allowed and once as served, and the tags and attributes are compared. Backs `npm run decks:check-html`. Does not
 * throw for disallowed HTML; a deck that does not parse at all throws a DeckError as parseDeck does.
 */
export function auditHtml(input: Pick<ParseDeckInput, 'markdown' | 'themes'>): HtmlFinding[] {
  const render = (permissive: boolean): string[] => {
    const marp = createMarp(input.themes, permissive);
    installExerciseFence(marp, []);
    try {
      return marp.render(input.markdown, { htmlAsArray: true }).html;
    } catch (e) {
      throw new DeckError(`Could not render deck: ${e instanceof Error ? e.message : String(e)}`);
    }
  };
  const before = render(true);
  const after = render(false);
  const findings: HtmlFinding[] = [];
  // Slide numbers as the author sees them: the exercise slide counts once, dashboards are not in `before`.
  before.forEach((raw, i) => {
    const kept = tagCounts(after[i] ?? '');
    const was = tagCounts(raw);
    // An element that is gone altogether is reported once, not again for each of its attributes.
    const gone = new Set([...was].filter(([, e]) => e.kind === 'element' && !kept.has(`${e.name}`)).map(([, e]) => e.name.slice(1, -1)));
    for (const [key, e] of was) {
      if (e.kind === 'attribute' && gone.has(e.name.slice(1).split(' ')[0]!)) continue;
      const lost = e.count - (kept.get(key)?.count ?? 0);
      if (lost > 0) findings.push({ slide: i + 1, kind: e.kind, name: e.name, ...(e.value !== undefined ? { value: e.value } : {}), count: lost });
    }
  });
  return findings;
}
