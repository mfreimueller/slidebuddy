import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import { auditHtml, parseDeck } from '../src/lib/decks/parse.js';
import { filterStyle, safeDeckCss } from '../src/lib/decks/html_policy.js';

// Raw HTML in a deck is untrusted (docs/spec-security-hardening.md §6): the slides end up in the page via {@html}.

const THEME = '/* @theme tiny */\n@import "default";\nsection { color: red; }';

function render(markdown: string): { html: string; css: string } {
  const d = parseDeck({
    slug: 'd',
    markdown: `---\ntheme: tiny\n---\n\n${markdown}`,
    themes: [THEME],
    assetBase: '/api/decks/d/assets',
    version: 'v',
  });
  return { html: d.slides.map((s) => s.html).join('\n'), css: d.css };
}
const html = (markdown: string) => render(markdown).html;

/** The tags of the served HTML, so the checks do not depend on how Marp formats them. */
function tags(out: string): { name: string; attrs: Record<string, string> }[] {
  return [...out.matchAll(/<([a-z][a-z0-9-]*)((?:\s+[^\s=<>/]+(?:="[^"]*")?)*)\s*\/?>/gi)].map((m) => ({
    name: m[1]!.toLowerCase(),
    attrs: Object.fromEntries([...(m[2] ?? '').matchAll(/([^\s=<>/]+)(?:="([^"]*)")?/g)].map((a) => [a[1]!.toLowerCase(), a[2] ?? ''])),
  }));
}
// Whatever the input, no served tag may be one of these, and no served attribute one of those.
const FORBIDDEN_TAGS = ['script', 'iframe', 'object', 'embed', 'form', 'input', 'button', 'textarea', 'base', 'meta', 'link', 'style', 'noscript', 'math', 'use', 'foreignobject', 'animate', 'set', 'image', 'title', 'template', 'frame', 'frameset', 'applet'];
// Tags Marp itself puts around every slide are not what is under test.
const MARP_TAGS = new Set(['svg', 'foreignobject', 'section', 'div']);

function expectClean(out: string): void {
  for (const t of tags(out)) {
    if (!MARP_TAGS.has(t.name)) expect(FORBIDDEN_TAGS, `<${t.name}> served`).not.toContain(t.name);
    for (const [a, v] of Object.entries(t.attrs)) {
      expect(a, `${a} on <${t.name}>`).not.toMatch(/^on/);
      expect(['target', 'srcdoc', 'formaction', 'xlink:href', 'rel', 'name', 'contenteditable']).not.toContain(a);
      if (['href', 'src', 'poster', 'cite', 'srcset'].includes(a)) {
        const decoded = v.replace(/&amp;/g, '&').replace(/[\u0000- ]/g, '').toLowerCase();
        expect(decoded, `${a} on <${t.name}>`).not.toMatch(/^(javascript|vbscript|data:(?!image\/(png|jpe?g|gif|webp|avif|bmp);base64,)|file|blob)/);
      }
      if (a === 'style') expect(v.toLowerCase()).not.toMatch(/expression|javascript:|vbscript:|@import|behavior|binding|\\|position:\s*(fixed|sticky)/);
    }
  }
}

describe('deck HTML allowlist: elements', () => {
  const ATTACKS: [string, string][] = [
    ['script', '<script>alert(1)</script>'],
    ['script with src', '<script src="https://evil/x.js"></script>'],
    ['script, mixed case', '<ScRiPt>alert(1)</sCrIpT>'],
    ['script, no closing', '<script>alert(1)'],
    ['script in a block', '<div>\n<script>alert(1)</script>\n</div>'],
    ['iframe', '<iframe src="https://evil/"></iframe>'],
    ['iframe srcdoc', '<iframe srcdoc="<script>alert(1)</script>"></iframe>'],
    ['object', '<object data="https://evil/x.swf"></object>'],
    ['embed', '<embed src="https://evil/x">'],
    ['form', '<form action="https://evil/"><input name="p"><button>go</button></form>'],
    ['base', '<base href="https://evil/">'],
    ['meta', '<meta http-equiv="refresh" content="0;url=https://evil/">'],
    ['link', '<link rel="stylesheet" href="https://evil/x.css">'],
    ['style element in a paragraph', 'a <style>@import url(https://evil/x.css);</style> b'],
    ['noscript with a closing-tag attribute', '<noscript><p title="</noscript><img src=x onerror=alert(1)>">'],
    ['textarea', '<textarea><img src=x onerror=alert(1)></textarea>'],
    ['title', '<title><img src=x onerror=alert(1)></title>'],
    ['math', '<math><mi xlink:href="javascript:alert(1)">x</mi></math>'],
    ['template', '<template><img src=x onerror=alert(1)></template>'],
    ['onerror on img', '<img src=x onerror=alert(1)>'],
    ['onerror on img, quoted and spaced', '<img src="x" onerror = "alert(1)" >'],
    ['onload on svg', '<svg onload="alert(1)"><circle r="1"/></svg>'],
    ['onclick, mixed case', '<div OnClIcK="alert(1)">x</div>'],
    ['onmouseover on a', '<a href="https://ok.example" onmouseover="alert(1)">x</a>'],
    ['slash instead of space', '<img/src=x/onerror=alert(1)>'],
    ['attribute in a heading', '## <img src=x onerror=alert(1)> title'],
    ['raw html in a list item', '- <img src=x onerror=alert(1)>\n- <script>alert(1)</script>'],
    ['raw html in a table cell', '| a |\n|---|\n| <img src=x onerror=alert(1)> |'],
    ['raw html in a blockquote', '> <iframe src="https://evil/"></iframe>'],
    ['unclosed attribute quote', '<img src="x onerror=alert(1) >'],
    ['unclosed tag, then a real one', '<div style="x" <img src=x onerror=alert(1)'],
    ['> inside an attribute value', '<a href="x" title="a><img src=x onerror=alert(1)>">t</a>'],
    ['quote junk after attributes', "<a href='x' onmouseover=alert(1) \"x>t</a>"],
    ['null byte in the tag name', '<scr\u0000ipt>alert(1)</scr\u0000ipt>'],
    ['comment around script', '<!-- --><script>alert(1)</script><!-- -->'],
    ['comment with a tag inside', '<!-- <img src=x onerror=alert(1)> -->'],
    ['CDATA', '<![CDATA[<script>alert(1)</script>]]>'],
    ['svg script', '<svg><script>alert(1)</script></svg>'],
    ['svg foreignObject', '<svg><foreignObject><iframe src="https://evil/"></iframe></foreignObject></svg>'],
    ['svg use with href', '<svg><use href="https://evil/x.svg#a"/></svg>'],
    ['svg use with xlink:href', '<svg><use xlink:href="data:image/svg+xml;base64,AAAA#a"/></svg>'],
    ['svg animate on href', '<svg><a><animate attributeName="href" values="javascript:alert(1)"/><text>x</text></a></svg>'],
    ['svg set on href', '<svg><a href="#"><set attributeName="href" to="javascript:alert(1)"/><text>x</text></a></svg>'],
    ['svg a with xlink:href', '<svg><a xlink:href="javascript:alert(1)"><text>x</text></a></svg>'],
    ['svg image', '<svg><image href="https://evil/x.png"/></svg>'],
    ['svg style element', '<svg><style>@import url(https://evil/x.css)</style></svg>'],
    ['svg title breaking out', '<svg><title><img src=x onerror=alert(1)></title></svg>'],
    ['svg fill with an external url', '<svg><rect width="1" fill="url(https://evil/x.svg#a)"/></svg>'],
  ];

  it.each(ATTACKS)('%s', (_name, md) => {
    const out = html(md);
    expectClean(out);
  });

  it('shows disallowed elements as text, so a deck still renders', () => {
    const out = html('<script>alert(1)</script>');
    expect(out).toContain('&lt;script&gt;alert(1)&lt;/script&gt;');
    expect(html('<iframe src="https://evil/"></iframe>')).toContain('&lt;iframe');
  });

  it('drops comments (directives are parsed before that)', () => {
    const out = html('<!-- _class: lead -->\n# Hi\n\n<!-- a comment -->');
    expect(out).not.toContain('a comment');
    expect(out).toContain('class="lead"');
  });

  it('does not let raw html forge the exercise mount point', () => {
    const out = html('<div data-exercise="0"></div>');
    expect(out).not.toContain('data-exercise');
  });

  it('does not throw for disallowed html in a strict (write) parse either', () => {
    expect(() =>
      parseDeck({ slug: 'd', markdown: '# A\n\n<script>1</script><iframe></iframe>', themes: [THEME], assetBase: '/a', version: 'v', maxExercisesPerSlide: 1 })
    ).not.toThrow();
  });
});

describe('deck HTML allowlist: URLs', () => {
  const BAD: [string, string][] = [
    ['javascript', 'javascript:alert(1)'],
    ['mixed case', 'JaVaScRiPt:alert(1)'],
    ['tab inside the scheme', 'java&#x09;script:alert(1)'],
    ['newline inside the scheme', 'java&#10;script:alert(1)'],
    ['named entity for tab and colon', '&Tab;javascript&colon;alert(1)'],
    ['numeric entity for j', '&#106;avascript:alert(1)'],
    ['entity without semicolon', '&#106avascript:alert(1)'],
    ['hex entity, many zeros', '&#x00006A;avascript:alert(1)'],
    ['leading control characters', '\u0001\u0002 javascript:alert(1)'],
    ['leading space', '   javascript:alert(1)'],
    ['zero-width space inside', 'java​script:alert(1)'],
    ['soft hyphen inside', 'java­script:alert(1)'],
    ['vbscript', 'vbscript:msgbox(1)'],
    ['data html', 'data:text/html,<script>alert(1)</script>'],
    ['data html base64', 'data:text/html;base64,PHNjcmlwdD5hbGVydCgxKTwvc2NyaXB0Pg=='],
    ['data svg', 'data:image/svg+xml;base64,PHN2ZyBvbmxvYWQ9YWxlcnQoMSk+'],
    ['file', 'file:///etc/passwd'],
    ['blob', 'blob:https://x/1'],
    ['jar', 'jar:https://x/y.jar!/'],
  ];

  it.each(BAD)('a href with %s is dropped', (_n, url) => {
    const out = html(`<a href="${url}">x</a>`);
    expectClean(out);
    expect(tags(out).find((t) => t.name === 'a')!.attrs.href ?? '').toBe('');
  });

  it.each(BAD)('an img src with %s is dropped', (_n, url) => {
    const out = html(`<img src="${url}">`);
    expectClean(out);
    expect(tags(out).find((t) => t.name === 'img')!.attrs.src ?? '').toBe('');
  });

  it('is not fooled by a second round of entity decoding', () => {
    const out = html('<a href="&amp;#106;avascript:alert(1)">x</a>');
    expectClean(out);
    // What the browser reads back (one round of decoding) is text that is no scheme, let alone javascript:.
    const href = tags(out).find((t) => t.name === 'a')!.attrs.href!;
    expect(href.replace(/&amp;/g, '&')).toBe('&amp;#106;avascript:alert(1)');
  });

  it('keeps http(s), mailto, relative and fragment links, and escapes & in them', () => {
    const out = html('<a href="https://ok.example/?a=1&b=2">a</a> <a href="http://ok.example">b</a> <a href="mailto:a@b.example">c</a> <a href="docs/x.html">d</a> <a href="/abs">e</a> <a href="#frag">f</a> <a href="//cdn.example/x">g</a>');
    const hrefs = tags(out).filter((t) => t.name === 'a').map((t) => t.attrs.href);
    expect(hrefs).toEqual(['https://ok.example/?a=1&amp;b=2', 'http://ok.example', 'mailto:a@b.example', 'docs/x.html', '/abs', '#frag', '//cdn.example/x']);
  });

  it('allows a data:image src (no SVG) and relative images, which are mapped to the asset route', () => {
    const out = html('<img src="data:image/png;base64,AAAA"> <img src="a.png"> <img src="https://x.example/b.png">');
    const srcs = tags(out).filter((t) => t.name === 'img').map((t) => t.attrs.src);
    expect(srcs).toEqual(['data:image/png;base64,AAAA', '/api/decks/d/assets/a.png', 'https://x.example/b.png']);
  });

  it('accepts srcset candidates that pass, drops the whole value when one does not', () => {
    const good = tags(html('<img src="a.png" srcset="a.png 1x, https://x.example/b.png 2x">')).find((t) => t.name === 'img')!;
    expect(good.attrs.srcset).toBe('a.png 1x, https://x.example/b.png 2x');
    for (const bad of ['a.png 1x, javascript:alert(1) 2x', 'data:image/png;base64,AAAA 1x', 'a.png 1x, &#106;avascript:alert(1) 2x']) {
      const img = tags(html(`<img src="a.png" srcset="${bad}">`)).find((t) => t.name === 'img')!;
      expect(img.attrs.srcset ?? '', bad).toBe('');
    }
  });

  it('drops target and rel (no window.opener, no reverse tabnabbing)', () => {
    const a = tags(html('<a href="https://ok.example" target="_blank" rel="opener">x</a>')).find((t) => t.name === 'a')!;
    expect(a.attrs).toEqual({ href: 'https://ok.example' });
  });

  it('video and audio take http(s) or relative sources only, a poster image like src', () => {
    const out = html('<video src="javascript:1" poster="data:image/svg+xml;base64,AAAA" controls></video><audio src="https://x.example/a.mp3" controls></audio><video src="data:video/mp4;base64,AAAA"></video>');
    const [v1, a, v2] = tags(out).filter((t) => t.name === 'video' || t.name === 'audio');
    expect(v1!.attrs.src ?? '').toBe('');
    expect(v1!.attrs.poster ?? '').toBe('');
    expect(a!.attrs.src).toBe('https://x.example/a.mp3');
    expect(v2!.attrs.src ?? '').toBe('');
  });

  it('markdown links and images with bad schemes never become links or images', () => {
    const out = html(
      '[a](javascript:alert(1)) [b](JAVASCRIPT:alert(1)) [c](&#106;avascript:alert(1)) [d](data:text/html;base64,AAAA) [e](vbscript:x)\n\n![f](javascript:alert(1)) ![g](data:image/svg+xml;base64,AAAA)\n\n![bg](javascript:alert(1))'
    );
    expectClean(out);
    expect(tags(out).filter((t) => t.name === 'a' || t.name === 'img')).toEqual([]);
  });

  it('markdown links with good schemes still work', () => {
    const out = html('[a](https://ok.example/x) [b](mailto:a@b.example) [c](rel/x.html) ![d](https://x.example/d.png)');
    expect(tags(out).filter((t) => t.name === 'a').map((t) => t.attrs.href)).toEqual(['https://ok.example/x', 'mailto:a@b.example', 'rel/x.html']);
    expect(out).toContain('src="https://x.example/d.png"');
  });
});

describe('deck HTML allowlist: style attributes', () => {
  const BAD = [
    'background:url(javascript:alert(1))',
    'background:url("javascript:alert(1)")',
    "background:url('  javascript:alert(1)')",
    'background:url(&#106;avascript:alert(1))',
    'background:url(data:image/svg+xml;base64,AAAA)',
    'background:url(data:text/html,x)',
    'width:expression(alert(1))',
    'width:EXPRESSION (alert(1))',
    'width:exp/**/ression(alert(1))',
    'color:\\72 ed',
    'behavior:url(x.htc)',
    '-moz-binding:url(https://evil/x.xml#a)',
    'background:image-set("https://evil/x.png" 1x)',
    'background:image("https://evil/x.png")',
    'background:src("https://evil/x.png")',
    'background:u\\72l(https://evil/x.png)',
    'position:fixed;top:0;left:0;width:100vw;height:100vh',
    'position: STICKY',
    '@import url(https://evil/x.css)',
  ];
  it.each(BAD)('drops %s', (decl) => {
    const out = html(`<div style="${decl.replace(/"/g, '&quot;')}">x</div>`);
    expectClean(out);
    expect(filterStyle(decl.replace(/&quot;/g, '"'))).not.toMatch(/javascript|expression|image-set|behavior|binding|fixed|sticky|\\|@import/i);
  });

  it('cannot leave the attribute or the element, whatever the value contains', () => {
    const out = html('<div style="color:red&quot;&gt;&lt;script&gt;alert(1)&lt;/script&gt;&lt;b a=&quot;">x</div>');
    expectClean(out);
    expect(out).not.toContain('<script');
  });

  it('keeps plain declarations and urls to images (relative, https, data:image)', () => {
    expect(filterStyle('color: red; width: 50%; background: url(a.png); margin:0 auto')).toBe('color:red;width:50%;background:url(a.png);margin:0 auto');
    expect(filterStyle("background-image:url('https://x.example/a.png')")).toBe("background-image:url('https://x.example/a.png')");
    expect(filterStyle('background:url(data:image/png;base64,AAAA)')).toBe('background:url(data:image/png;base64,AAAA)');
    expect(filterStyle('--x: 1px; transform: rotate(5deg); position:absolute; font-family: "Fira Sans", sans-serif')).toBe(
      '--x:1px;transform:rotate(5deg);position:absolute;font-family:"Fira Sans", sans-serif'
    );
  });

  it('keeps a declaration list together when a quote never closes (an apostrophe in a header)', () => {
    expect(filterStyle("--header:Don't stop;color:red")).toBe("--header:Don't stop;color:red");
  });

  it('keeps the allowed declarations of a style with a bad one, and the relative url is mapped to the asset route', () => {
    const out = html('<div style="color:red;background:url(javascript:1);background-image:url(bg.png)">x</div>');
    expect(tags(out).find((t) => t.name === 'div' && t.attrs.style)!.attrs.style).toBe('color:red;background-image:url(/api/decks/d/assets/bg.png)');
  });

  it('also cleans the style attributes Marp writes from directives and image keywords', () => {
    const out = html(
      '<!-- _color: "red;position:fixed;top:0" -->\n<!-- _backgroundImage: "url(javascript:alert(1))" -->\n<!-- _backgroundColor: \'red" onmouseover="alert(1)\' -->\n# x\n\n![w:100px h:20 blur:expression(1)](a.png)'
    );
    expectClean(out);
    const styles = tags(out).map((t) => t.attrs.style ?? '').join('|');
    expect(styles).not.toMatch(/fixed|javascript:|expression/);
    expect(styles).toContain('color:red');
  });
});

describe('deck HTML allowlist: what decks use stays', () => {
  it('keeps the highlight box, columns, text, tables and images with their classes and styles', () => {
    const out = html(
      '<div class="highlight-box warning"><p>Careful</p></div>\n\n<div class="columns"><div>\n\nA\n\n</div><div>\n\nB\n\n</div></div>\n\n<img src="images/a.png" alt="A" style="width:50%;float:right">\n\n<span class="small" title="t" lang="de">x</span> <br> <kbd>Ctrl</kbd> <sub>1</sub><sup>2</sup> <mark>m</mark> <del>d</del>\n\n<table><thead><tr><th colspan="2" align="center">h</th></tr></thead><tbody><tr><td>1</td><td>2</td></tr></tbody></table>\n\n<details open><summary>s</summary>t</details>\n\n<center><small>c</small></center>'
    );
    expect(out).toContain('<div class="highlight-box warning"><p>Careful</p></div>');
    expect(out).toContain('<div class="columns">');
    expect(out).toContain('<img src="/api/decks/d/assets/images/a.png" alt="A" style="width:50%;float:right" />');
    expect(out).toContain('<span class="small" title="t" lang="de">x</span>');
    expect(out).toContain('<kbd>Ctrl</kbd>');
    expect(out).toContain('<th colspan="2" align="center">h</th>');
    expect(out).toContain('<details open>');
    expect(out).not.toContain('&lt;');
  });

  it('keeps a simple inline SVG, with local paint references only', () => {
    const out = html(
      '<svg viewBox="0 0 100 50" width="200" xmlns="http://www.w3.org/2000/svg" class="icon"><defs><linearGradient id="g" x1="0" y1="0" x2="1" y2="0"><stop offset="0" stop-color="#f00"/><stop offset="1" stop-color="#00f"/></linearGradient></defs><rect x="1" y="1" width="98" height="48" rx="4" fill="url(#g)" stroke="black" stroke-width="2"/><circle cx="50" cy="25" r="10" fill="none" transform="rotate(10 50 25)"/><path d="M0 0 L10 10 Z" stroke="#333"/><text x="5" y="5" font-size="8" text-anchor="middle">Hi</text></svg>'
    );
    expect(out).not.toContain('&lt;');
    for (const t of ['svg', 'lineargradient', 'stop', 'rect', 'circle', 'path', 'text']) expect(tags(out).map((x) => x.name)).toContain(t);
    expect(out).toContain('fill="url(#g)"');
    expect(out).toContain('xmlns="http://www.w3.org/2000/svg"');
  });

  it('exercise fences, code blocks, math and emoji are not touched', () => {
    const ex = JSON.stringify({ type: 'mc', title: 'T', question: '<img src=x onerror=alert(1)>', options: ['a', 'b'], correctIndex: 1 });
    const d = parseDeck({ slug: 'd', markdown: '# A\n\n```exercise\n' + ex + '\n```\n\n```html\n<script>x</script>\n```\n\n$$x^2$$ :smile:', themes: [THEME], assetBase: '/a', version: 'v' });
    expect(d.slides[0]!.html).toContain('<div data-exercise="0"></div>');
    expect(d.slides[0]!.html).toContain('mjx-container');
    expect(d.slides[0]!.html).toContain('&#x3C;');
    expect(d.slides[0]!.html).not.toMatch(/<script/i);
  });

  it('the pilot fixture keeps everything it uses', () => {
    const read = (p: string) => readFileSync(resolve(import.meta.dirname, '../fixtures/decks', p), 'utf8');
    const findings = auditHtml({ markdown: read('decks/06-tdd-first/deck.md'), themes: [read('themes/spengergasse.css')] });
    expect(findings).toEqual([]);
  });
});

describe('auditHtml', () => {
  it('lists what the allowlist drops or changes, per slide', () => {
    const findings = auditHtml({
      markdown: '# One\n\n<div class="ok" onclick="x">a</div>\n\n---\n\n<script>1</script> <a href="javascript:1" target="_blank">x</a>\n\n<!-- comment -->',
      themes: [THEME],
    });
    expect(findings).toEqual(
      expect.arrayContaining([
        { slide: 1, kind: 'attribute', name: '<div onclick>', value: 'x', count: 1 },
        { slide: 2, kind: 'element', name: '<script>', count: 1 },
        { slide: 2, kind: 'attribute', name: '<a href>', value: 'javascript:1', count: 1 },
        { slide: 2, kind: 'attribute', name: '<a target>', value: '_blank', count: 1 },
      ])
    );
    expect(findings.some((f) => f.slide === 1 && f.name === '<div class>')).toBe(false);
  });

  it('finds nothing in a deck of allowed html', () => {
    expect(auditHtml({ markdown: '# A\n\n<div class="highlight-box"><p>x</p></div>\n\n![](a.png)', themes: [THEME] })).toEqual([]);
  });
});

describe('deck CSS', () => {
  it('cannot close the style element, however </style is spelled or recombined', () => {
    const nasty = ['a{content:"</style><script>alert(1)</script>"}', 'a{content:"</st</style yle"}', 'a{b:</STYLE >}'];
    for (const css of nasty) {
      const out = safeDeckCss(css);
      expect(out).not.toMatch(/<\//);
      // The apps used to strip `</style` once; stripping what is left must change nothing.
      expect(out.replace(/<\/style/gi, '')).toBe(out);
    }
  });

  it('is clean for a deck whose own <style> tries to break out', () => {
    const { css } = render('<style>\nsection::after { content: "</st</style yle><script>alert(1)</script>"; }\n</style>\n\n# x');
    expect(css).not.toMatch(/<\/style/i);
    expect(css).not.toContain('<script');
  });

  it('keeps Google Fonts imports and drops other @import rules', () => {
    const css =
      "@import url('https://fonts.googleapis.com/css?family=Roboto');a{b:c}@import url(https://evil.example/x.css);@import 'https://evil.example/y.css';@import \"https://fonts.googleapis.com/css2?family=X\";d{e:f}";
    const out = safeDeckCss(css);
    expect(out).toContain('fonts.googleapis.com/css?family=Roboto');
    expect(out).toContain('fonts.googleapis.com/css2?family=X');
    expect(out).not.toContain('evil.example');
    expect(out).toContain('a{b:c}');
    expect(out).toContain('d{e:f}');
  });

  it('keeps the theme: the Spengergasse css is unchanged', () => {
    const theme = readFileSync(resolve(import.meta.dirname, '../fixtures/decks/themes/spengergasse.css'), 'utf8');
    expect(safeDeckCss(theme)).toBe(theme);
  });

  it('scopes a deck <style> below the slide, so it cannot restyle the app around it', () => {
    const { css } = render('<style>body { background: red } .app { display: none }</style>\n\n# x');
    expect(css).toContain('div.marpit > svg > foreignObject > section body{background:red}');
    expect(css).not.toMatch(/(^|\})body\{background:red/);
  });
});

describe('deck HTML allowlist: broken markup, combined', () => {
  // Pieces of broken and hostile markup, stuck together in a fixed pseudo-random order: whatever comes out of the
  // parser must still be free of the forbidden tags, attributes and schemes.
  const PIECES = [
    '<', '>', '"', "'", '`', '=', '/', '<img src=x onerror=alert(1)', '<a href="javascript:alert(1)"', '<svg onload=alert(1)>', '</svg>',
    '<script>', '</script>', '<style>', '</style>', '<div style="', '<div class="', '">', "'>", '<p title="', '<!--', '-->', '<![CDATA[', ']]>',
    '<noscript>', '</noscript>', '<textarea>', '</textarea>', '<title>', '</title>', '<iframe src=//evil>', '<b onclick=1>', '&lt;', '&#x3c;script&#x3e;',
    '<use href=#a>', '<animate attributeName=href values=javascript:1>', '<foreignObject>', '</foreignObject>', '<math>', '<img', ' src=', ' onerror=', '\n\n',
    '\n', '  ', '\t', '[x](javascript:1)', '![y](javascript:1)', '<a href=', 'javascript:', 'data:text/html,', '\u0000', '<scr', 'ipt>',
  ];
  let seed = 12345;
  const next = () => (seed = (seed * 1103515245 + 12345) & 0x7fffffff) / 0x7fffffff;

  it('never serves a forbidden tag, event attribute or scheme', () => {
    for (let i = 0; i < 400; i++) {
      const n = 3 + Math.floor(next() * 8);
      const md = Array.from({ length: n }, () => PIECES[Math.floor(next() * PIECES.length)]!).join('');
      let out: string;
      try {
        out = html(md);
      } catch (e) {
        throw new Error(`rendering threw for ${JSON.stringify(md)}: ${String(e)}`);
      }
      try {
        expectClean(out);
      } catch (e) {
        throw new Error(`${JSON.stringify(md)} served ${JSON.stringify(out)}: ${String(e)}`);
      }
    }
  });
});

describe('side effects on harmless decks', () => {
  const render = (markdown: string) => parseDeck({ slug: 'd', markdown, themes: [], assetBase: '/a', version: 'v' });

  it.each(['', 'text', 'html', 'xml', 'jsx'])('leaves a style attribute shown in a %s code sample alone', (lang) => {
    const html = render('# C\n\n```' + lang + '\n<div style="position:fixed;behavior:none">\n```\n').slides[0]!.html;
    const text = html.replace(/<[^>]+>/g, '');
    expect(text).toContain('position:fixed;behavior:none');
  });

  it('still filters the style attribute of a real tag', () => {
    expect(render('<div style="color:red;position:fixed">x</div>').slides[0]!.html).not.toContain('position:fixed');
    expect(render('---\n_color: "red;position:fixed"\n---\n# x').slides[0]!.html).not.toMatch(/style="[^"]*position:fixed/);
  });

  it("keeps the fonts of Marp's own themes", () => {
    expect(render('---\ntheme: gaia\n---\n# x').css).toContain('https://fonts.bunny.net/');
  });
});
