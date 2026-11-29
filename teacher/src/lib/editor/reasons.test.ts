import { describe, expect, it } from 'vitest';
import { analyze } from './forms';
import { reasonKey } from './reasons';

describe('reasonKey', () => {
	it('knows every reason the model produces for typical slides', () => {
		const cases: [string, string][] = [
			['| a | b\n|---|---\n| 1 | 2', 'table'],
			['## H\n\n| a |\n|---|\n| 1 |\n\n| b |\n|---|\n| 2 |', 'severalTables'],
			['## H\n\n- l\n\n| a |\n|---|\n| 1 |', 'tableMixed'],
			['## H\n\n> quote', 'blockquote'],
			['# Only h1', 'headingLevel'],
			['## H', 'headingOnly'],
			['## H\n\n```a\n```\n\n```b\n```', 'severalCode'],
			['', 'empty']
		];
		for (const [md, key] of cases) {
			const r = analyze(md).reason;
			expect(r, md).not.toBeNull();
			expect(reasonKey(r!).key, md).toBe(key);
		}
	});
	it('extracts the heading level', () => {
		expect(reasonKey('heading level 3 (only ## is a form heading)')).toEqual({ key: 'headingLevel', level: 3 });
	});
	it('falls back to other', () => {
		expect(reasonKey('something new').key).toBe('other');
	});
});
