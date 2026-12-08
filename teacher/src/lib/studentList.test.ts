import { describe, expect, it } from 'vitest';
import { parseStudentList } from './studentList.js';

describe('parseStudentList', () => {
	it('parses tab, semicolon and comma separated lines in any field order', () => {
		const r = parseStudentList('Max\tMustermann\tmax@x.at\nanna@x.at;Anna Berg\nLea, Huber, LEA@X.at');
		expect(r.map((l) => [l.name, l.email, l.status])).toEqual([
			['Max Mustermann', 'max@x.at', 'new'],
			['Anna Berg', 'anna@x.at', 'new'],
			['Lea Huber', 'lea@x.at', 'new']
		]);
	});

	it('ignores blank lines and keeps original line numbers', () => {
		const r = parseStudentList('\n  \nA B; a@x.at\r\n\r\nC D; c@x.at');
		expect(r.map((l) => l.line)).toEqual([3, 5]);
	});

	it('flags per-line errors', () => {
		const r = parseStudentList('Max\nA;a@x.at;b@x.at\n;m@x.at\nMax;max@x\n' + 'N'.repeat(201) + ';n@x.at');
		expect(r.map((l) => l.error)).toEqual(['noEmail', 'multipleEmails', 'noName', 'invalidEmail', 'nameTooLong']);
		expect(r.every((l) => l.status === 'error')).toBe(true);
	});

	it('flags a duplicate email in the list (later line) and marks existing course students', () => {
		const r = parseStudentList('A;a@x.at\nB;A@X.at\nC;c@x.at', ['C@x.at']);
		expect(r.map((l) => [l.status, l.error])).toEqual([
			['new', undefined],
			['error', 'duplicate'],
			['existing', undefined]
		]);
	});

	it('returns nothing for empty input', () => {
		expect(parseStudentList('')).toEqual([]);
	});
});
