# Design tokens — "Back-row legible" (exported from Figma 2026-11-29)

Figma file: https://www.figma.com/design/IIYNY7PYqcsWEPXcY57CAP (file key `IIYNY7PYqcsWEPXcY57CAP`)
Pages: "Components" (component specs), "Screens – Presentations" (the approved screens for this phase).
Fonts: Atkinson Hyperlegible Next (UI) + Atkinson Hyperlegible Mono (codes, code, numbers). Slides themselves
keep the deck theme's fonts (Spengergasse theme: Roboto / Roboto Condensed via the theme's own @import).

```css
:root {
  --color-bg-page: #f7f4ee;
  --color-bg-surface: #ffffff;
  --color-bg-subtle: #f1ede4;
  --color-bg-selected: #e8ecff;
  --color-bg-primary: #2741d6;
  --color-bg-primary-hover: #1e33b0;
  --color-bg-live: #fff3bf;
  --color-bg-correct: #ddf3ec;
  --color-bg-correct-strong: #0b7a5e;
  --color-bg-incorrect: #fde8dd;
  --color-bg-incorrect-strong: #c2410c;
  --color-bg-partial: #fbf0d9;
  --color-bg-partial-strong: #b7791f;
  --color-bg-chart-neutral: #7c86b8;
  --color-bg-stage: #10142a;
  --color-text-primary: #1a1f36;
  --color-text-secondary: #3a4060;
  --color-text-muted: #5b6178;
  --color-text-subtle: #8a8fa3;
  --color-text-inverse: #ffffff;
  --color-text-action: #2741d6;
  --color-text-info: #1e33b0;
  --color-text-live: #6b4e00;
  --color-text-correct: #0b7a5e;
  --color-text-incorrect: #c2410c;
  --color-text-danger: #a3360a;
  --color-text-partial: #8a5a12;
  --color-border-default: #e3ded3;
  --color-border-strong: #d9d3c7;
  --color-border-selected: #2741d6;
  --color-border-correct: #0b7a5e;
  --color-border-incorrect: #c2410c;
  --color-border-emphasis: #1a1f36;
  --color-status-live: #e0a800;
  --color-status-online: #0b7a5e;
  --color-status-offline: #8a8fa3;
  --space-1: 4px; --space-2: 8px; --space-3: 12px; --space-4: 16px; --space-5: 20px; --space-6: 24px;
  --space-8: 32px; --space-10: 40px; --space-12: 48px; --space-14: 56px; --space-20: 80px;
  --radius-sm: 8px; --radius-md: 12px; --radius-lg: 16px; --radius-xl: 24px; --radius-full: 999px;
  --border-width-thin: 1px; --border-width-default: 1.5px; --border-width-strong: 2px;
}
```

Text styles (family style size / line-height, letter-spacing):
- Projector/Code display: Mono Bold 72/80, 4% · Projector/Title: Next Bold 48/56, -1% · Projector/Option: Mono Regular 30/38
- Projector/Number: Mono Bold 40/44 · Projector/Body: Next Medium 22/30
- Heading/H1: Next Bold 32/40, -1% · H2: Next Bold 26/32, -0.5% · H3: Next Bold 20/26
- Body/L: Next Regular 18/27 · Body/M: 16/24 · Body/S: 14/20
- Label/L: Next Bold 18/22 · Label/M: Next Bold 16/20 · Label/S: Next SemiBold 14/18 · Label/Eyebrow: Next Bold 13/16, 8%, uppercase
- Code/L: Mono Regular 17/24 · Code/M: Mono Regular 15/22

Rules: correct/incorrect always icon + word + color (never color alone). No names on projector-facing views
(initials only). Mono font with ligatures off.
