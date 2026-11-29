import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import { analyze, joinDeck, splitDeck, normalise, fromForm } from './index';

function findDecks(dir: string): string[] {
	const out: string[] = [];
	for (const name of readdirSync(dir)) {
		if (name === 'node_modules' || name.startsWith('.git')) continue;
		const p = join(dir, name);
		const st = statSync(p);
		if (st.isDirectory()) out.push(...findDecks(p));
		else if (name === 'deck.md') out.push(p);
	}
	return out.sort();
}

interface Stats {
	byType: Map<string, number>;
	reasons: Map<string, number>;
	samples: Map<string, string>;
	total: number;
}

function checkDeck(file: string, stats: Stats): void {
	const text = readFileSync(file, 'utf8');
	const parts = splitDeck(text);
	expect(joinDeck(parts), `${file} split/join`).toBe(text);
	for (const [i, s] of parts.slides.entries()) {
		const a = analyze(s.md);
		stats.total++;
		stats.byType.set(a.form.type, (stats.byType.get(a.form.type) ?? 0) + 1);
		if (a.form.type === 'markdown') {
			const reason = (a.reason ?? 'unknown').replace(/\(line .*$/, '(…)');
			stats.reasons.set(reason, (stats.reasons.get(reason) ?? 0) + 1);
			if (!stats.samples.has(reason)) stats.samples.set(reason, `${file} #${i + 1}: ${a.reason}`);
		} else {
			expect(normalise(fromForm(a.form)), `${file} slide ${i + 1}`).toBe(normalise(s.md));
		}
	}
}

function newStats(): Stats {
	return { byType: new Map(), reasons: new Map(), samples: new Map(), total: 0 };
}

function summary(title: string, stats: Stats, files: number): string {
	const pct = (n: number) => `${((100 * n) / Math.max(1, stats.total)).toFixed(1)}%`;
	const lines = [`${title}: ${files} decks, ${stats.total} slides`];
	for (const [t, n] of [...stats.byType].sort((a, b) => b[1] - a[1])) lines.push(`  ${t.padEnd(12)} ${String(n).padStart(5)}  ${pct(n)}`);
	lines.push('  fallback reasons:');
	for (const [r, n] of [...stats.reasons].sort((a, b) => b[1] - a[1]).slice(0, 25))
		lines.push(`  ${String(n).padStart(5)}  ${r}\n         e.g. ${stats.samples.get(r)}`);
	return lines.join('\n');
}

describe('fixture decks', () => {
	const dir = resolve(process.cwd(), '../backend/fixtures/decks');
	const files = findDecks(dir);
	it('finds the fixtures', () => expect(files.length).toBeGreaterThan(0));
	it('split/join byte-identical and forms round-trip', () => {
		const stats = newStats();
		for (const f of files) checkDeck(f, stats);
		expect(stats.total).toBeGreaterThan(0);
	});
});

const corpusDir = process.env.SLIDEBUDDY_DECK_CORPUS;
describe.skipIf(!corpusDir)('real deck corpus (SLIDEBUDDY_DECK_CORPUS)', () => {
	it('split/join byte-identical, forms round-trip, prints a summary', () => {
		const files = findDecks(corpusDir!);
		const stats = newStats();
		for (const f of files) checkDeck(f, stats);
		console.log(summary('Corpus', stats, files.length));
		expect(files.length).toBeGreaterThan(0);
	});
});
