import fc from 'fast-check';
import { expect, it } from 'vitest';
import { escapeLatex, htmlToLatex, latexToHtml, numberFootnotes, readFootnote } from '../../src/lib/latex';
import { sanitizeEditorHtml } from '../../src/lib/sanitize';

const note = (body, number = '') => `\\footnote${number}{${body}}`;
function visual(source) {
  const root = document.createElement('div');
  root.innerHTML = sanitizeEditorHtml(latexToHtml(source));
  numberFootnotes(root);
  return root;
}
const markers = (root) => Array.from(root.querySelectorAll('input.texure-footnote'));

it('model-checks every document of up to five automatic, explicitly numbered, and ordinary paragraphs', () => {
  // Finite model: every word of length 0..5 over three paragraph kinds, including every reordering.
  for (let length = 0; length <= 5; length++) {
    for (let id = 0; id < 3 ** length; id++) {
      const kinds = Array.from({ length }, (_, i) => Math.floor(id / 3 ** i) % 3);
      const paragraphs = kinds.map((kind, i) => `P${i}` + ['', note('N' + i), note('N' + i, '[7]')][kind]);
      const root = visual(paragraphs.join('\n\n'));
      for (const order of [kinds, [...kinds].reverse()]) {
        const labels = order.flatMap((kind, i) => kind === 0 ? [] :
          [String(kind === 2 ? 7 : order.slice(0, i + 1).filter((k) => k === 1).length)]);
        expect(markers(root).map((el) => el.value)).toEqual(labels);
        expect(markers(root).map((el) => el.getAttribute('aria-label'))).toEqual(labels.map((n) => 'Edit footnote ' + n));
        expect(htmlToLatex(root)).toBe(paragraphs.join('\n\n'));
        root.replaceChildren(...Array.from(root.children).reverse());
        numberFootnotes(root);
        paragraphs.reverse();
      }
    }
  }
});

it('preserves generated escaped text, nested groups and raw footnote LaTeX through visual editing', () => {
  const token = fc.constantFrom('word', ' ', '\n\n\n', '😀', '{}', '\\textit{a{b}}', '\\{', '\\}',
    '$x$', '% ignored }\n', '<img title="&">', '100\\%', '\\textbackslash{}');
  fc.assert(fc.property(fc.array(token, { maxLength: 16 }), (tokens) => {
    const body = tokens.join('');
    const command = note(body);
    const root = visual('Before' + command + ' after');
    expect(markers(root)).toHaveLength(1);
    const parsed = readFootnote(markers(root)[0].dataset.texureLatex);
    expect(parsed.raw ? parsed.text : escapeLatex(parsed.text)).toBe(body);
    root.lastChild.lastChild.textContent = ' changed';
    expect(htmlToLatex(root)).toBe('Before' + command + ' changed');
  }), { seed: 605, numRuns: 180 });
});

it('fuzzes truncated, escaped, and unbalanced arguments without accepting trailing commands as part of a note', () => {
  const char = fc.constantFrom('{', '}', '[', ']', ' ', '\\', '$', '%', '\n', 'a', '𐐷');
  fc.assert(fc.property(fc.array(char, { maxLength: 90 }), (chars) => {
    const command = note(chars.join(''));
    const result = readFootnote(command);
    if (result) expect(result.prefix + (result.raw ? result.text : escapeLatex(result.text)) + '}').toBe(command);
    expect(readFootnote(command + '\\other{}')).toBeNull();
    expect(() => visual(command)).not.toThrow();
  }), { seed: 34117, numRuns: 220 });
});

it('keeps footnote-shaped literals out of numbering in code, comments, math and escaped commands', () => {
  const fake = note('literal');
  const root = visual(['Before', '\\verb|' + fake + '|', '% ' + fake, '$' + fake + '$',
    '\\begin{verbatim}\n' + fake + '\n\\end{verbatim}', '\\' + fake, 'After' + note('real')].join('\n\n'));
  expect(markers(root).map((el) => el.dataset.texureLatex)).toEqual([note('real')]);
  expect(readFootnote('\\footnote{open')).toBeNull();
  expect(readFootnote('\\footnote{x% closing brace hidden}')).toBeNull();
  expect(readFootnote('\\footnote[3] {\\textbf{nested}}')).toEqual({ prefix: '\\footnote[3] {', raw: true, text: '\\textbf{nested}' });
});

it('preserves indent commands inside a footnote and leading blank lines in a neighboring listing', () => {
  const body = '{\\leftskip=1em\\relax inside\\par}';
  const command = note(body);
  const listing = '\\begin{verbatim}\n\ncode\n\\end{verbatim}';
  const root = visual(command + '\n\n' + listing);
  expect(markers(root)[0].dataset.texureLatex).toBe(command);
  expect(root.querySelector('textarea').value).toBe('\ncode');
});
