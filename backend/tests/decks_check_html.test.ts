import { describe, expect, it } from 'vitest';
import { checkDeckHtml, formatHtmlReport } from '../src/lib/decks/check_html.js';
import { getDeckStore } from '../src/lib/decks/store.js';
import { assignDeck } from './course_fixtures.js';
import { seedDeck } from './deck_fixtures.js';
import { useTestDb } from './helpers.js';

const t = useTestDb();
const md = (title: string, body: string) => `---\nmarp: true\ntitle: ${title}\n---\n\n${body}\n`;

describe('decks:check-html', () => {
  it('lists decks, slides and what would be dropped; clean decks are only counted', async () => {
    await seedDeck('clean', md('Clean', '# A\n\n<div class="highlight-box"><p>fine</p></div>'));
    await seedDeck('dirty', md('Dirty', '# A\n\n---\n\n<script>1</script>\n\n<a href="javascript:x" onclick="y">z</a>'));
    const check = await checkDeckHtml(t.current().db);
    expect(check.checked).toBe(2);
    expect(check.decks.find((d) => d.slug === 'clean')!.findings).toEqual([]);
    const text = formatHtmlReport(check);
    expect(text).toContain('dirty  "Dirty"');
    expect(text).toContain('slide 2: element <script> dropped');
    expect(text).toContain('slide 2: attribute <a href> dropped or changed: "javascript:x"');
    expect(text).toContain('slide 2: attribute <a onclick> dropped or changed: "y"');
    expect(text).not.toContain('clean ');
    expect(text).toContain('2 deck(s) and snapshot(s) checked, 1 with findings.');
  });

  it('also checks a snapshot that a course still points at, when it differs from the current deck', async () => {
    const db = t.current().db;
    await seedDeck('old', md('Old', '# A\n\n<iframe src="https://evil.example/"></iframe>'));
    const id = await getDeckStore().snapshot('old');
    await db`UPDATE decks SET markdown = ${md('Old', '# A\n\nnow clean')} WHERE slug = 'old'`;
    await assignDeck(db, 'POS-3AHIF', 'old', 1, 1);
    await db`UPDATE course_decks SET pinned_snapshot_id = ${id} WHERE deck_slug = 'old'`;
    const check = await checkDeckHtml(db);
    const snap = check.decks.find((d) => d.kind === 'snapshot')!;
    expect(snap).toMatchObject({ slug: 'old', snapshotId: id });
    expect(snap.findings.map((f) => f.name)).toEqual(['<iframe>']);
    expect(formatHtmlReport(check)).toContain(`old (snapshot ${id})`);
  });

  it('reports a deck that does not render (here: a broken theme) and goes on', async () => {
    const db = t.current().db;
    await seedDeck('plain', md('Plain', '# A'));
    await db`INSERT INTO deck_themes (name, css, updated_at) VALUES ('bad', 'section { }', ${new Date()})`;
    const check = await checkDeckHtml(db);
    expect(check.decks[0]!.error).toMatch(/Invalid theme CSS/);
    expect(formatHtmlReport(check)).toContain('does not render');
  });
});
