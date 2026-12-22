import { expect, it } from 'vitest';
import fc from 'fast-check';
import { compareSource } from '../../src/features/documents/documentDiff';

it('aligns inserted lines and keeps separate saved/current line numbers', () => {
  const result = compareSource('header\nold\nfooter\n', 'header\nnew\nextra\nfooter\n');
  expect(result.rows).toEqual([
    { kind: 'context', oldLine: 1, newLine: 1, text: 'header\n' },
    { kind: 'remove', oldLine: 2, newLine: null, text: 'old\n' },
    { kind: 'add', oldLine: null, newLine: 2, text: 'new\n' },
    { kind: 'add', oldLine: null, newLine: 3, text: 'extra\n' },
    { kind: 'context', oldLine: 3, newLine: 4, text: 'footer\n' },
  ]);
});

it('distinguishes missing final newline and differing line endings exactly', () => {
  const result = compareSource('a\r\nb\n', 'a\nb');
  expect(result.rows.filter((row) => row.kind === 'remove').map((row) => row.text)).toEqual(['a\r\n', 'b\n']);
  expect(result.rows.filter((row) => row.kind === 'add').map((row) => row.text)).toEqual(['a\n', 'b']);
  expect(compareSource('', '').rows).toEqual([]);
});

it('reconstructs both inputs exactly across generated edits and line endings', () => {
  const source = fc.array(fc.tuple(fc.string({ maxLength: 16 }), fc.constantFrom('', '\n', '\r\n', '\r')), { maxLength: 22 })
    .map((parts) => parts.map(([text, end]) => text + end).join(''));
  fc.assert(fc.property(source, source, (before, after) => {
    const { rows, status } = compareSource(before, after);
    if (before === after) { expect(status).toBe('identical'); return; }
    expect(rows.filter((row) => row.kind !== 'add').map((row) => row.text).join('')).toBe(before);
    expect(rows.filter((row) => row.kind !== 'remove').map((row) => row.text).join('')).toBe(after);
    for (const [line, kind] of [['oldLine', 'add'], ['newLine', 'remove']]) {
      expect(rows.filter((row) => row.kind !== kind).map((row) => row[line])).toEqual(
        Array.from({ length: rows.filter((row) => row.kind !== kind).length }, (_, i) => i + 1),
      );
    }
  }), { seed: 131001, numRuns: 500 });
});

it('declines expensive comparisons without claiming that changes were shown', () => {
  expect(compareSource('a\n'.repeat(2000), 'b\n'.repeat(2000))).toEqual({ status: 'too-large', rows: [] });
  expect(compareSource('a'.repeat(300000), 'b')).toEqual({ status: 'too-large', rows: [] });
  expect(compareSource('a'.repeat(300000), 'a'.repeat(300000))).toEqual({ status: 'identical', rows: [] });
});
