import { expect, it } from 'vitest';
import fc from 'fast-check';
import { spreadsheetRows, spreadsheetHtml, spreadsheetLatex, parseSpreadsheet } from '../../src/lib/spreadsheet';
import { latexToHtml, htmlToLatex } from '../../src/lib/latex';
import { sanitizeEditorHtml } from '../../src/lib/sanitize';

const fields = (html) => {
  const div = document.createElement('div');
  div.innerHTML = html;
  return Array.from(div.querySelectorAll('tr'), tr => Array.from(tr.querySelectorAll('textarea'), field => field.value));
};

const asTsv = rows => rows.map(row => row.map(value =>
  /["\n\t]/.test(value) ? '"' + value.replaceAll('"', '""') + '"' : value
).join('\t')).join('\r\n');

it('model-checks literal cells and row boundaries for every 1×2 and 2×2 grid over the bounded alphabet', () => {
  const alphabet = ['', 'X', '&', '\\', '"', '\n', '\t', '{', '}'];
  let verified = 0;
  for (const a of alphabet) for (const b of alphabet) {
    const first = [a, b];
    const verify = (rows) => {
      expect(spreadsheetRows(asTsv(rows))).toEqual(rows);
      const lines = spreadsheetLatex(rows).split('\n');
      expect(lines[0]).toBe('\\begin{tabular}{ll}');
      expect(lines.at(-1)).toBe('\\end{tabular}');
      expect(lines).toHaveLength(rows.length + 2);
      expect(parseSpreadsheet('ll', lines.slice(1, -1).join('\n'))).toEqual(rows);
      verified++;
    };
    verify([first]);
    for (const c of alphabet) for (const d of alphabet) verify([first, [c, d]]);
  }
  expect(verified).toBe(81 + 6561);
});

it('round-trips generated grids through the sanitized visual editor and preserves neighboring content', () => {
  const cell = fc.string({ unit: fc.constantFrom('a', 'X', '0', '=', ' ', '\n', '\t', '😀', '"', '$', '%', '#', '&', '{', '}', '\\', '^', '~', '<', '>', '|', '_'), maxLength: 18 });
  const grid = fc.integer({ min: 1, max: 4 }).chain(cols =>
    fc.array(fc.array(cell, { minLength: cols, maxLength: cols }), { minLength: 1, maxLength: 4 }));
  fc.assert(fc.property(grid, rows => {
    const source = htmlToLatex(sanitizeEditorHtml(spreadsheetHtml(rows)));
    expect(fields(sanitizeEditorHtml(latexToHtml('Before\n\n' + source + '\n\nAfter')))).toEqual(rows);
    expect(htmlToLatex(sanitizeEditorHtml(latexToHtml(source)))).toBe(source);
  }), { seed: 19021, numRuns: 200 });
});

it('fuzzes malformed clipboard text and verifies every accepted rectangle against a canonical TSV encoding', () => {
  fc.assert(fc.property(fc.string({ unit: fc.constantFrom('a', '"', '\t', '\r', '\n', '=', '<', '中'), maxLength: 120 }), plain => {
    const rows = spreadsheetRows(plain);
    if (!rows) return;
    expect(rows.every(row => row.length === rows[0].length && row.length >= 2)).toBe(true);
    expect(spreadsheetRows(asTsv(rows))).toEqual(rows);
  }), { seed: 91271, numRuns: 1500 });
});

it('reads single-row, single-column HTML, empty cells and embedded breaks as plain text', () => {
  const table = '<table><tr><th><b>R&amp;D</b></th></tr><tr><td>A<br>B</td></tr></table>';
  expect(spreadsheetRows('', '<meta charset=utf-8><google-sheets-html-origin>' + table + '</google-sheets-html-origin>')).toEqual([['R&D'], ['A\nB']]);
  expect(spreadsheetRows('A\t"One\nTwo"', '<table><tr><td>A</td><td><div>One</div><div>Two</div></td></tr></table>')).toEqual([['A', 'One\nTwo']]);
  expect(spreadsheetRows('1\t2\t\r\n')).toEqual([['1', '2', '']]);
  expect(spreadsheetRows('1\t"two ""words"""')).toEqual([['1', 'two "words"']]);
  for (const html of [table + '<p>ordinary content</p>', table + table, '<table><tr><td colspan="2">x</td></tr></table>', '<p>Regular text</p>']) {
    expect(spreadsheetRows('1\t2', html)).toBeNull();
  }
  for (const text of ['prose\nnext line', 'Title\na\tb', 'a\t"one"x']) expect(spreadsheetRows(text)).toBeNull();
  expect(parseSpreadsheet('ll', String.raw`{a} & {\textbf{B}} \\`)).toBeNull();
  expect(parseSpreadsheet('lll', String.raw`{a} & {B} \\`)).toBeNull();
  expect(parseSpreadsheet('ll', 'a & b')).toBeNull();
});
