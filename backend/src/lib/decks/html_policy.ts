import type { MarpOptions } from '@marp-team/marp-core/full';

// What raw HTML in a deck may contain (docs/spec-security-hardening.md §6). Slides are put into the page with
// {@html} in both apps, the tokens live in localStorage, and decks can be written by agent tokens, so a deck is not
// trusted. Marp's `html` option takes an allowlist: tags and attributes outside it are escaped or dropped, comments
// vanish (directives are parsed before that), and an attribute can be given a function that rewrites its value.
// Everything Marp or the exercise fence generates itself does not pass through here.
//
// Not allowed at all: script, style (Marpit handles `<style>` blocks itself and scopes them), iframe, object, embed, form
// and its controls, base, meta, link, SVG `use`/`a`/`image`/`foreignObject`/`animate*`/`set`, every `on*` attribute,
// `target`/`rel`, `name`, `srcset` values with `data:`, and `data-*` (the exercise mount point is `data-exercise`).

type HtmlAllowList = Exclude<NonNullable<MarpOptions['html']>, boolean>;
type Attrs = Record<string, true | ((value: string) => string)>;

/** Control characters, whitespace and invisible characters browsers ignore inside a URL scheme. */
const INVISIBLE = /[\u0000-\u0020\u007f-\u009f\u00ad\u200b-\u200f\u2028\u2029\u2060\ufeff]/g;
const CONTROL = /[\u0000-\u001f\u007f-\u009f\u00ad\u200b-\u200f\u2028\u2029\u2060\ufeff]/g;

const IMAGE_DATA = /^data:image\/(?:png|jpe?g|gif|webp|avif|bmp);base64,[a-z0-9+/=]*$/i;

/**
 * The text of the attribute as a browser will read it back: `&` becomes `&amp;`, so a value that survived our check
 * cannot turn into something else through a second round of entity decoding.
 */
const emit = (v: string) => v.replace(/&/g, '&amp;');

type UrlKind = { schemes: string[]; dataImage: boolean };

/** `href`/`src` filter: a relative reference or one of `schemes`; `data:image/*` (no SVG) when `dataImage`. '' otherwise. */
function urlFilter({ schemes, dataImage }: UrlKind): (value: string) => string {
  return (value) => {
    const shown = value.replace(CONTROL, '').trim();
    const squashed = value.replace(INVISIBLE, '');
    // A colon before the first / ? # makes it a scheme (or something a browser might take for one): check it.
    const scheme = /^([^/?#:]*):/.exec(squashed)?.[1]?.toLowerCase();
    if (scheme === undefined) return emit(shown);
    if (schemes.includes(scheme)) return emit(shown);
    if (dataImage && scheme === 'data' && IMAGE_DATA.test(squashed)) return emit(squashed);
    return '';
  };
}

const hrefUrl = urlFilter({ schemes: ['http', 'https', 'mailto'], dataImage: false });
const srcUrl = urlFilter({ schemes: ['http', 'https'], dataImage: true });
const mediaUrl = urlFilter({ schemes: ['http', 'https'], dataImage: false });

/** `srcset`: `url [descriptor]` candidates; no `data:` (its comma would break the split). One bad candidate drops all. */
function srcset(value: string): string {
  const out: string[] = [];
  for (const candidate of value.split(',')) {
    const m = /^\s*(\S+)(?:\s+([0-9.]+[wx]))?\s*$/.exec(candidate);
    const url = m ? mediaUrl(m[1]!) : '';
    if (!m || url === '') return '';
    out.push(m[2] ? `${url} ${m[2]}` : url);
  }
  return out.join(', ');
}

// ---- style attributes ----

/**
 * Splits on `;` outside quotes and parentheses (`url(data:...;base64,...)`), the way a browser's CSS parser does, so a
 * quote that never closes swallows the rest into its declaration (an apostrophe in a Marp `header:` is legal there).
 */
function splitDeclarations(css: string): string[] {
  const parts: string[] = [];
  let depth = 0;
  let quote = '';
  let start = 0;
  for (let i = 0; i < css.length; i++) {
    const ch = css[i]!;
    if (quote) {
      if (ch === quote) quote = '';
    } else if (ch === '"' || ch === "'") quote = ch;
    else if (ch === '(') depth++;
    else if (ch === ')') depth = Math.max(0, depth - 1);
    else if (ch === ';' && depth === 0) {
      parts.push(css.slice(start, i));
      start = i + 1;
    }
  }
  parts.push(css.slice(start));
  return parts;
}

const PROPERTY = /^(?:--[a-z0-9_-]+|-?[a-z][a-z0-9-]*)$/i;
const BAD_PROPERTY = /^(?:behavior|-moz-binding|-ms-behavior)$/i;
// Escapes can hide any keyword; comments and braces have no business in a declaration.
const BAD_VALUE = /\\|\/\*|\*\/|expression\s*\(|javascript:|vbscript:|-moz-binding|behavior\s*:|image-set\s*\(|(?:^|[^a-z-])(?:image|src|element|paint|cross-fade)\s*\(/i;
const URL_CALL = /url\(\s*(?:"([^"]*)"|'([^']*)'|([^)"'\s]*))\s*\)/gi;
const cssUrl = urlFilter({ schemes: ['http', 'https'], dataImage: true });

function safeDeclaration(decl: string): string | null {
  const colon = decl.indexOf(':');
  if (colon < 0) return null;
  const prop = decl.slice(0, colon).trim();
  const value = decl.slice(colon + 1).trim();
  if (!PROPERTY.test(prop) || BAD_PROPERTY.test(prop) || value === '' || BAD_VALUE.test(decl)) return null;
  // Fixed/sticky would let a slide cover the app around it.
  if (/^position$/i.test(prop) && /fixed|sticky/i.test(value)) return null;
  let ok = true;
  const rest = value.replace(URL_CALL, (_m, a?: string, b?: string, c?: string) => {
    const url = (a ?? b ?? c ?? '').trim();
    if (url === '' || cssUrl(url) === '') ok = false;
    return '';
  });
  // Any `url(` left over was not in the form checked above.
  if (!ok || /url\s*\(/i.test(rest)) return null;
  return `${prop}:${value}`;
}

/** The declarations of a decoded `style` value that are plain values (see docs/spec-security-hardening.md §6). */
export function filterStyle(value: string): string {
  return splitDeclarations(value)
    .map(safeDeclaration)
    .filter((d): d is string => d !== null)
    .join(';');
}

/** `style` attribute function for Marp's allowlist (Marp escapes quotes and angle brackets itself). */
export const safeStyle = (value: string): string => emit(filterStyle(value));

const ENTITY = { '&quot;': '"', '&lt;': '<', '&gt;': '>', '&amp;': '&', '&#39;': "'" } as Record<string, string>;
const attrText = (v: string) => v.replace(/&(?:quot|lt|gt|amp|#39);/g, (m) => ENTITY[m]!);
const attrEscape = (v: string) => v.replace(/&/g, '&amp;').replace(/"/g, '&quot;').replace(/</g, '&lt;').replace(/>/g, '&gt;');

/** A whole opening tag. Text never has a raw `<`, but highlighted code keeps raw quotes, so a sample may show ` style="…"`. */
const TAG = /<[a-z](?:"[^"]*"|'[^']*'|[^"'>])*>/gi;

/**
 * Marp writes some `style` attributes itself from author input (directives such as `color:`/`backgroundImage:`, image
 * keywords, headers); they do not pass through the allowlist. Filters every `style="..."` of the rendered slide.
 */
export function sanitizeStyleAttributes(html: string): string {
  return html.replace(TAG, (tag) =>
    tag.replace(/(\sstyle=)"([^"]*)"/g, (_m, attr: string, value: string) => `${attr}"${attrEscape(filterStyle(attrText(value)))}"`)
  );
}

// ---- other attribute values ----

const plain = (re: RegExp) => (value: string) => (re.test(value.trim()) ? value.trim() : '');
const idValue = plain(/^[a-z][a-z0-9_:.-]{0,99}$/i);
const langValue = plain(/^[a-z0-9-]{1,35}$/i);
const roleValue = plain(/^[a-z-]{1,40}$/i);
const dirValue = (value: string) => (['ltr', 'rtl', 'auto'].includes(value.trim().toLowerCase()) ? value.trim().toLowerCase() : '');
const xmlnsValue = (value: string) => (value.trim() === 'http://www.w3.org/2000/svg' ? value.trim() : '');

/** SVG paths, point lists, lengths and transforms: numbers, units and a few keywords only. */
const geometry = plain(/^[a-z0-9\s.,%+-]*$/i);
const pathData = plain(/^[mlhvcsqtaz0-9\s.,e+-]*$/i);
const transform = plain(/^[a-z0-9\s.,()+-]*$/i);

/** Paint and other presentation values; `url(...)` only to something in the same SVG (`url(#id)`). */
function presentation(value: string): string {
  const v = value.trim();
  if (v.length > 500 || /[^\w\s.,#%()+'"-]/.test(v)) return '';
  for (const m of v.matchAll(/url\(\s*['"]?\s*([^)'"]*)/gi)) if (!m[1]!.trim().startsWith('#')) return '';
  return v;
}

const GLOBAL: Attrs = {
  class: true,
  id: idValue,
  style: safeStyle,
  title: true,
  lang: langValue,
  dir: dirValue,
  role: roleValue,
  'aria-label': true,
  'aria-labelledby': true,
  'aria-describedby': true,
  'aria-hidden': true,
  'aria-live': true,
  'aria-expanded': true,
  'aria-current': true,
  'aria-roledescription': true,
};

const PRESENTATION = [
  'fill',
  'fill-opacity',
  'fill-rule',
  'stroke',
  'stroke-width',
  'stroke-linecap',
  'stroke-linejoin',
  'stroke-dasharray',
  'stroke-dashoffset',
  'stroke-opacity',
  'stroke-miterlimit',
  'opacity',
  'font-family',
  'font-size',
  'font-weight',
  'font-style',
  'text-anchor',
  'dominant-baseline',
  'letter-spacing',
  'clip-path',
  'clip-rule',
  'marker-start',
  'marker-mid',
  'marker-end',
  'stop-color',
  'stop-opacity',
];

const TABLE_CELL: Attrs = { width: true, rowspan: true, colspan: true, align: true, valign: true };
const MEDIA: Attrs = { autoplay: true, controls: true, loop: true, muted: true, preload: true, playsinline: true, width: true, height: true };

function tag(attrs: Attrs = {}): Attrs {
  return { ...GLOBAL, ...attrs };
}

function svgTag(attrs: Record<string, (v: string) => string> = {}): Attrs {
  const presentationAttrs = Object.fromEntries(PRESENTATION.map((a) => [a, presentation]));
  return tag({ transform, ...presentationAttrs, ...attrs });
}

const TEXT_TAGS = [
  'abbr', 'address', 'article', 'aside', 'b', 'bdi', 'bdo', 'big', 'caption', 'center', 'cite', 'code', 'dd', 'div', 'dl', 'dt', 'em',
  'figcaption', 'figure', 'footer', 'h1', 'h2', 'h3', 'h4', 'h5', 'h6', 'header', 'hr', 'i', 'kbd', 'li', 'mark', 'nav', 'p', 'picture', 'pre',
  'q', 'rp', 'rt', 'ruby', 's', 'samp', 'small', 'span', 'strike', 'strong', 'sub', 'summary', 'sup', 'u', 'ul', 'var', 'wbr', 'br',
  'tbody', 'tfoot', 'thead', 'tr',
];

/** The allowlist handed to Marp as its `html` option. All names lower case: that is how the filter compares them. */
export const HTML_ALLOWLIST: HtmlAllowList = Object.assign(
  Object.create(null) as HtmlAllowList,
  Object.fromEntries(TEXT_TAGS.map((t) => [t, tag()])),
  {
    a: tag({ href: hrefUrl }),
    blockquote: tag({ cite: hrefUrl }),
    q: tag({ cite: hrefUrl }),
    del: tag({ cite: hrefUrl, datetime: true }),
    ins: tag({ cite: hrefUrl, datetime: true }),
    time: tag({ datetime: true }),
    details: tag({ open: true }),
    col: tag({ align: true, valign: true, span: true, width: true }),
    colgroup: tag({ align: true, valign: true, span: true, width: true }),
    ol: tag({ reversed: true, start: true, type: true }),
    li: tag({ type: true, value: true }),
    table: tag({ width: true, border: true, align: true, valign: true }),
    td: tag(TABLE_CELL),
    th: tag(TABLE_CELL),
    img: tag({ align: true, alt: true, decoding: true, height: true, loading: true, src: srcUrl, srcset, sizes: true, width: true }),
    source: { src: mediaUrl, srcset, sizes: true, media: true, type: true, width: true, height: true },
    audio: tag({ ...MEDIA, src: mediaUrl }),
    video: tag({ ...MEDIA, src: mediaUrl, poster: srcUrl }),
    // Inline SVG: shapes, text and gradients. No use, a, image, foreignObject, script, style, animation or filter.
    svg: svgTag({ viewbox: geometry, width: geometry, height: geometry, preserveaspectratio: plain(/^[a-z\s]*$/i), xmlns: xmlnsValue }),
    g: svgTag(),
    defs: tag(),
    path: svgTag({ d: pathData, pathlength: geometry }),
    circle: svgTag({ cx: geometry, cy: geometry, r: geometry }),
    ellipse: svgTag({ cx: geometry, cy: geometry, rx: geometry, ry: geometry }),
    line: svgTag({ x1: geometry, y1: geometry, x2: geometry, y2: geometry }),
    polyline: svgTag({ points: geometry }),
    polygon: svgTag({ points: geometry }),
    rect: svgTag({ x: geometry, y: geometry, width: geometry, height: geometry, rx: geometry, ry: geometry }),
    text: svgTag({ x: geometry, y: geometry, dx: geometry, dy: geometry }),
    tspan: svgTag({ x: geometry, y: geometry, dx: geometry, dy: geometry }),
    lineargradient: svgTag({ x1: geometry, y1: geometry, x2: geometry, y2: geometry, gradientunits: presentation, gradienttransform: transform, spreadmethod: presentation }),
    radialgradient: svgTag({ cx: geometry, cy: geometry, r: geometry, fx: geometry, fy: geometry, gradientunits: presentation, gradienttransform: transform, spreadmethod: presentation }),
    stop: svgTag({ offset: geometry }),
    clippath: svgTag({ clippathunits: presentation }),
    marker: svgTag({ markerwidth: geometry, markerheight: geometry, refx: geometry, refy: geometry, orient: presentation, markerunits: presentation, viewbox: geometry }),
  }
);

// ---- deck CSS ----

/** `@import` rules (with their URL), for the filter below. */
const IMPORT_RULE = /@import\s*(?:url\(\s*(?:"([^"]*)"|'([^']*)'|([^)"'\s]*))\s*\)|"([^"]*)"|'([^']*)')[^;{}]*(?:;|(?=\}|$))/gi;
const IMPORT_ALLOWED = /^https:\/\/fonts\.(?:googleapis\.com|bunny\.net)\//i;

/**
 * The CSS Marp renders for a deck (theme plus the deck's own `<style>` blocks), made safe to put into a `<style>` element:
 * no `</` (written `<\/`, the same in a CSS string and invalid anywhere else, so nothing can close the element,
 * however `</style` is spelled, and no single-pass strip can recombine one), and `@import` of nothing but Google
 * Fonts (the Spengergasse theme), Bunny Fonts (Marp's own themes) or a same-origin path. Marpit scopes every rule below the slide (`div.marpit > svg > foreignObject >
 * section`), so a deck's CSS cannot restyle the app around the slide.
 */
export function safeDeckCss(css: string): string {
  return css
    .replace(IMPORT_RULE, (rule, a?: string, b?: string, c?: string, d?: string, e?: string) => {
      const url = (a ?? b ?? c ?? d ?? e ?? '').trim();
      return IMPORT_ALLOWED.test(url) || !/^(?:[a-z][a-z0-9+.-]*:|\/\/)/i.test(url.replace(INVISIBLE, '')) ? rule : '';
    })
    .replace(/<\//g, '<\\/');
}
