import type { SQLInstance } from '../../db/sql.js';
import { auditHtml, DeckError, type HtmlFinding } from './parse.js';

// Backs `npm run decks:check-html`: what the HTML allowlist (html_policy.ts) would drop or change in the decks that
// are stored now. Read-only, and it selects only columns that exist since migration 0008, so it can run on the server
// before a new version's migrations are applied.

export interface DeckHtmlReport {
  /** `deck` for the current content, `snapshot` for a version a presentation or an archived course still points at. */
  kind: 'deck' | 'snapshot';
  slug: string;
  title: string;
  snapshotId?: number;
  /** The deck does not render at all (independent of HTML); the message as the editor shows it. */
  error?: string;
  findings: HtmlFinding[];
}

export interface HtmlCheck {
  decks: DeckHtmlReport[];
  /** Number of decks and snapshots looked at, with or without findings. */
  checked: number;
}

interface DeckRow {
  slug: string;
  title: string;
  markdown: string;
}
interface SnapshotRow extends DeckRow {
  id: number;
  current: string;
}

function audit(base: Omit<DeckHtmlReport, 'findings' | 'error'>, markdown: string, themes: string[]): DeckHtmlReport {
  try {
    return { ...base, findings: auditHtml({ markdown, themes }) };
  } catch (e) {
    if (!(e instanceof DeckError)) throw e;
    return { ...base, findings: [], error: e.message };
  }
}

export async function checkDeckHtml(db: SQLInstance): Promise<HtmlCheck> {
  const themes = (await db<{ css: string }[]>`SELECT css FROM deck_themes ORDER BY name`).map((r) => r.css);
  const decks = await db<DeckRow[]>`SELECT slug, title, markdown FROM decks WHERE deleted_at IS NULL ORDER BY slug`;
  // Snapshots that a running or past presentation, or a course's pinned deck, still shows; the ones equal to the current deck are the same check.
  const snapshots = await db<SnapshotRow[]>`
    SELECT s.id, d.slug, d.title, s.markdown, d.markdown AS current
    FROM deck_snapshots s JOIN decks d ON d.id = s.deck_id
    WHERE s.id IN (SELECT pinned_snapshot_id FROM course_decks WHERE pinned_snapshot_id IS NOT NULL)
       OR s.id IN (SELECT deck_snapshot_id FROM presentations WHERE deck_snapshot_id IS NOT NULL)
    ORDER BY d.slug, s.id`;
  const out: DeckHtmlReport[] = decks.map((d) => audit({ kind: 'deck', slug: d.slug, title: d.title }, d.markdown, themes));
  for (const s of snapshots) {
    if (s.markdown === s.current) continue;
    out.push(audit({ kind: 'snapshot', slug: s.slug, title: s.title, snapshotId: s.id }, s.markdown, themes));
  }
  return { decks: out, checked: decks.length + snapshots.length };
}

const clip = (s: string, n = 80) => (s.length > n ? `${s.slice(0, n - 1)}…` : s).replace(/\s+/g, ' ');

export function formatHtmlReport(check: HtmlCheck): string {
  const lines: string[] = [];
  let affected = 0;
  for (const d of check.decks) {
    if (d.findings.length === 0 && !d.error) continue;
    affected++;
    const where = d.kind === 'snapshot' ? `${d.slug} (snapshot ${d.snapshotId})` : d.slug;
    lines.push(`${where}  "${d.title}"`);
    if (d.error) lines.push(`  does not render: ${d.error}`);
    for (const f of d.findings) {
      const what = f.kind === 'element' ? `element ${f.name} dropped` : `attribute ${f.name} dropped or changed${f.value === undefined ? '' : `: "${clip(f.value)}"`}`;
      lines.push(`  slide ${f.slide}: ${what}${f.count > 1 ? ` (x${f.count})` : ''}`);
    }
  }
  lines.push(`${check.checked} deck(s) and snapshot(s) checked, ${affected} with findings.`);
  return lines.join('\n');
}
