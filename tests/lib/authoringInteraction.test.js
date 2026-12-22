import fc from 'fast-check';
import { expect, it } from 'vitest';
import { normalizeLatexForPdf } from '../../src/features/compiler/pdfDocument';
import { htmlToLatex, latexToHtml, numberFootnotes, readFootnote, splitLatexDocument } from '../../src/lib/latex';
import { sanitizeEditorHtml } from '../../src/lib/sanitize';
import { spreadsheetLatex } from '../../src/lib/spreadsheet';

const tex = String.raw;
const note = body => tex`\footnote{${body}}`;
const custom = body => tex`\detail{${body}}`;
const grid = cells => spreadsheetLatex([cells]);

function visual(source) {
  const root = document.createElement('div');
  root.innerHTML = sanitizeEditorHtml(latexToHtml(source));
  numberFootnotes(root);
  return root;
}

const markers = root => [...root.querySelectorAll('input.texure-footnote')];
const customFields = root => [...root.querySelectorAll('.texure-custom-latex textarea')];
const cells = root => [...root.querySelectorAll('table.texure-table textarea')].map(field => field.value);
const fieldValues = fields => fields.map(field => field.value);

it('only the outer construct owns nested notes, tables, and literal TeX commands', () => {
  const markerText = '__PROTECTED_BLOCK_0__';
  const nested = custom(note('inside custom') + grid(['inner', 'table']));
  const table = grid([note('cell text'), tex`\begin{tabular} 100% _` + markerText]);
  const handwritten = tex`\begin{tabular}{ll}
{\footnote{a}} & {b} \\
\end{tabular}`.replaceAll('\n', '\r\n');
  const outerEnv = tex`\begin{special}` + table + nested + tex`\end{special}`;
  const body = tex`\verb|}| and ` + custom('inside note') + '\r\n' + table + ' ' + markerText;
  const nativeNote = note(body);
  const source = [nested, table, handwritten, outerEnv, nativeNote, 'End'].join('\n\n');
  const root = visual(source);

  expect(fieldValues(customFields(root))).toEqual([nested, handwritten.replaceAll('\r\n', '\n'), outerEnv]);
  expect(cells(root)).toEqual([note('cell text'), tex`\begin{tabular} 100% _` + markerText]);
  expect(markers(root).map(marker => marker.getAttribute('aria-label'))).toEqual(['Edit footnote 1']);
  expect(readFootnote(markers(root)[0].dataset.texureLatex).text).toBe(body.replaceAll('\r\n', '\n'));
  root.lastElementChild.textContent = 'Edited';
  const saved = htmlToLatex(root);
  expect(saved).toBe(source.replace(/End$/, 'Edited'));
  expect(htmlToLatex(visual(saved))).toBe(saved);
  expect(normalizeLatexForPdf(saved)).toBe(saved);

  markers(root)[0].dataset.texureLatex = note('New note');
  expect(htmlToLatex(root)).toBe(saved.replace(nativeNote, note('New note')));
});

it('ignores quoted document boundaries even in fragments without an outer document', () => {
  for (const source of [
    custom(tex`\begin{document}body\end{document}`),
    note(tex`See \verb|\end{document}| and \end{document}`),
    tex`\begin{special}\end{document}\end{special}`,
  ]) {
    expect(splitLatexDocument(source)).toEqual({ preamble: '', body: source, end: '' });
    expect(htmlToLatex(visual(source))).toBe(source);
  }
});

it('keeps generated CRLF grids editable, unsupported cell syntax opaque, and malformed notes recoverable', () => {
  const table = grid(['a\nb', '#']).replaceAll('\n', '\r\n');
  const badTable = table.replace('{\\#}', '{\\unsupported{literal}}');
  const dangling = tex`\footnote{unfinished`;
  const explicit = tex`\footnote[19]{value}`;
  const root = visual([table, badTable, explicit, dangling].join('\n\n'));
  expect(cells(root)).toEqual(['a\nb', '#']);
  expect(markers(root).map(marker => marker.value)).toEqual(['19']);
  expect(fieldValues(customFields(root))).toEqual([badTable.replaceAll('\r\n', '\n'), dangling]);
  expect(htmlToLatex(root)).toBe([table.replaceAll('\r\n', '\n'), badTable, explicit, dangling].join('\n\n'));
});

it('keeps marker-shaped text literal in prose, source fields, notes and cells inside nested indentation', () => {
  const marker = '__PROTECTED_BLOCK_0__';
  const outer = custom(marker + ' $open');
  const inline = note(marker + tex` \verb|}| literal`);
  const table = grid([marker, tex`\footnote{cell text}`]);
  const indent = tex`{\leftskip=12pt\relax ${outer} ${inline}\par}`;
  const root = visual([marker, indent, table, '$x$'].join('\n\n'));
  expect(root.firstElementChild.textContent).toBe(marker);
  expect(fieldValues(customFields(root))).toEqual([outer]);
  expect(markers(root).map(el => el.dataset.texureLatex)).toEqual([inline]);
  expect(cells(root)).toEqual([marker, tex`\footnote{cell text}`]);
  const saved = htmlToLatex(root);
  for (const source of [outer, inline, table]) expect(saved).toContain(source);
  expect(root.querySelector('.math-inline')).toBeTruthy();
});

it('model-checks precedence for all sequences of up to three notes, opaque macros and tables', () => {
  const snippets = [note(custom('x')), custom(note('y')), grid([note('z'), 'text'])];
  let layer = [[]];
  let checked = 0;
  for (let depth = 0; depth <= 3; depth++) {
    const next = [];
    for (const kinds of layer) {
      const source = kinds.map(kind => snippets[kind]).join('\n\n');
      const root = visual(source);
      expect(markers(root)).toHaveLength(kinds.filter(kind => kind === 0).length);
      expect(customFields(root)).toHaveLength(kinds.filter(kind => kind === 1).length);
      expect(root.querySelectorAll('table')).toHaveLength(kinds.filter(kind => kind === 2).length);
      expect(htmlToLatex(root)).toBe(source);
      for (const k of snippets.keys()) next.push([...kinds, k]);
      checked++;
    }
    layer = next;
  }
  expect(checked).toBe(40);
});

it('property-checks mixed Unicode, escaped braces, comments and reserved tokens across repeated rebuilds', () => {
  const atom = fc.constantFrom('plain', '🪷', '{}', tex`\{`, tex`\}`, '100\\%', '% { ignored\r\n',
    '$a$', tex`\verb|}|`, tex`\footnote[2]{fake}`, tex`\detail{opaque}`, '__PROTECTED_BLOCK_4__', '<tag>');
  fc.assert(fc.property(fc.array(atom, { maxLength: 12 }), parts => {
    const body = parts.join('');
    const source = [custom(note(body)), note(custom(body)), grid([body.replaceAll('\r\n', '\n'), 'B'])].join('\n\n');
    const root = visual(source);
    expect(markers(root)).toHaveLength(1);
    expect(customFields(root)).toHaveLength(1);
    expect(root.querySelectorAll('table')).toHaveLength(1);
    expect(htmlToLatex(root)).toBe(source);
    expect(htmlToLatex(visual(htmlToLatex(root)))).toBe(source);
  }), { seed: 171093, numRuns: 90 });
});
