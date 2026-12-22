import { describe, expect, it } from 'vitest';
import fc from 'fast-check';
import { customLatexRanges } from '../../src/lib/customLatex';
import { htmlToLatex, latexToHtml, splitLatexDocument } from '../../src/lib/latex';
import { normalizeLatexForPdf } from '../../src/features/compiler/pdfDocument';
import { sanitizeEditorHtml } from '../../src/lib/sanitize';

const fields = (source) => {
  const root = document.createElement('div');
  root.innerHTML = sanitizeEditorHtml(latexToHtml(source));
  return root;
};
const fragments = (source) => [...customLatexRanges(source)].map(([from, to]) => source.slice(from, to));
const panel = (root) => [...root.querySelectorAll('.texure-custom-latex textarea')];
const macro = (body) => `\\decision{${body}}`;

describe('custom source', () => {
  it('preserves optional and nested arguments, comment-delimited lines and original CRLF', () => {
    const raw = "\\risk*[level={a]b}] % } and ] and \\end{document}\r\n {A  & 🔵\r\n\r\n\r\n\\textbf{B} \\{C\\} \\verb|}|}";
    const source = `Pre ${raw} post`;
    const root = fields(source);
    expect(panel(root).map((field) => field.value)).toEqual([raw.replaceAll('\r\n', '\n')]);
    expect(htmlToLatex(root)).toBe(source);
    expect(htmlToLatex(root.innerHTML)).toBe(source);
    panel(root)[0].value = '\\risk{edited}';
    expect(htmlToLatex(root)).toBe('Pre \\risk{edited} post');
  });

  it('makes custom environments atomic through formatting, code, nested environments and quoted end markers', () => {
    const raw = String.raw`\begin{decision}
{\leftskip=1em\relax Inside\par}
\begin{decision}Nested\end{decision}
% \end{decision}
\verb|\end{decision}|
\begin{lstlisting}
\end{decision}
\end{lstlisting}
\textbf{end} \end{decision}`;
    const root = fields('Before\n\n' + raw + '\n\nAfter');
    expect(panel(root).map((el) => el.value)).toEqual([raw]);
    expect(htmlToLatex(root)).toBe('Before\n\n' + raw + '\n\nAfter');
  });

  it('keeps native controls and protects custom source inside native markup', () => {
    const raw = macro('A');
    const data = '\\textbf{' + raw + '} \\href{https://example.test/15%20off}{' + raw + '}\n\n'
      + '{\\leftskip=3pt\\relax ' + raw + '\\par}\n\n'
      + '$\\operatorname{X}$\n\n\\begin{verbatim}\n' + raw + '\n\\end{verbatim}';
    const root = fields(data);
    expect(root.querySelector('b textarea').value).toBe(raw);
    expect(root.querySelector('a textarea').value).toBe(raw);
    expect(root.querySelector('p[style] textarea').value).toBe(raw);
    expect(root.querySelector('.math-inline')).toBeTruthy();
    expect(root.querySelector('.texure-codeblock textarea').value).toBe(raw);
    expect(panel(root)).toHaveLength(3);
    expect(htmlToLatex(root)).not.toContain('__PROTECTED_BLOCK_');
  });

  it('ignores literal boundary strings and keeps unsupported PDF source opaque to compatibility rewrites', () => {
    const raw = '\\risk{\\colorbox{transparent}{inside} __PROTECTED_BLOCK_0__ \uE002\uE0020\uE002}';
    const source = `\\newcommand{\\example}{\\begin{document}}\n\\begin{document}\n\\textcolor{transparent}{${raw}}\n% \\end{document}\n\\end{document}`;
    expect(splitLatexDocument(source).preamble).toBe('\\newcommand{\\example}{\\begin{document}}\n\\begin{document}');
    expect(normalizeLatexForPdf(source)).toBe(source.replace('\\textcolor{transparent}{' + raw + '}', raw));
    const markers = `__PROTECTED_BLOCK_0__ ${raw} __PROTECTED_BLOCK_1__`;
    expect(panel(fields(markers))).toHaveLength(1);
  });

  it('keeps unsupported control symbols, inline math delimiters and alternate heading forms intact', () => {
    const samples = [String.raw`\(\alpha + x\)`, String.raw`\,`, String.raw`\!{x}`, String.raw`\section[Short]{Long}`, String.raw`\section*{Title}`,
      String.raw`\begin {decision}line \textbf{T}\end {decision}`];
    const body = samples.join(' then ');
    expect(fragments(body)).toEqual(samples);
    expect(htmlToLatex(fields(body))).toBe(body);
    expect(fragments('\\hspace*{1em} $x$ \\textbf{A}')).toEqual([]);
  });

  it('escapes raw HTML in its source control and preserves whitespace at the edge of an unfinished fragment', () => {
    const raw = '\\custom{</textarea><b>literal</b>  \r\n\r\n  ';
    const root = fields(raw);
    expect(root.querySelector('b')).toBeNull();
    expect(htmlToLatex(root)).toBe(raw);
  });

  it('keeps unclosed arguments and environments editable without looping or dropping the remainder', () => {
    for (const raw of ['\\risk{open {', '\\begin{decision} % }\n no end', '\\unknown[unclosed', '\\verb|x|', '$unclosed \\custom{x}']) {
      expect(panel(fields('X ' + raw)).map((el) => el.value)).toEqual([raw]);
      expect(htmlToLatex(fields('X ' + raw))).toContain(raw);
    }
  });

  it('model-checks the scanner against recursively generated balanced syntax up to five atoms', () => {
    // Each trace inserts an independently constructed argument atom at the left of a known balanced suffix.
    // All 1 + 5 + ... + 5^5 = 3906 grammar traces are compared with the exact expected source boundaries.
    let layer = [''];
    let checked = 0;
    for (let depth = 0; depth <= 5; depth++) {
      const next = [];
      for (const body of layer) {
        const call = '\\custom[opt={]}]{' + body + '}';
        const text = 'p ' + call + '\\sibling{} end';
        expect([...customLatexRanges(text)]).toEqual([[2, 2 + call.length, false], [2 + call.length, text.length - 4, false]]);
        checked++;
        next.push('a' + body, '{' + body + '}', '\\}' + body, '% } ignored\n' + body, '\\verb|}|' + body);
      }
      layer = next;
    }
    expect(checked).toBe(3906);
  });

  it('property-checks opaque markup and literal Unicode through DOM sanitization, rebuild and PDF preparation', () => {
    const atoms = fc.constantFrom('a', '🚀', '§', '\u200B', '\n\n\n', '\r\n', '{inner}', '\\{', '\\}', '\\verb|}|',
      '% } ignored\n', '\\textit{A}', '<b>text</b>', '"', '&amp;', '\\colorbox{transparent}{x}', '__PROTECTED_BLOCK_0__');
    fc.assert(fc.property(fc.array(atoms, { maxLength: 18 }), (atoms) => {
      const raw = macro(atoms.join(''));
      const body = 'Before ' + raw + ' after';
      const root = fields(body);
      expect(panel(root).map((el) => el.value)).toEqual([raw.replace(/\r\n?/g, '\n')]);
      expect(htmlToLatex(root)).toBe(body);
      expect(normalizeLatexForPdf(body)).toBe(body);
    }), { seed: 9531, numRuns: 180 });
  });

  it('fuzzes malformed mixed syntax for ordered nonempty disjoint source ranges', () => {
    const atoms = fc.constantFrom('\\x', '\\begin{x}', '\\end{x}', '{', '[', '}', ']', '\\{', '$', '\\%', '%', '\\verb|',
      '\\begin{verbatim}', '\\end{verbatim}', '\n', '\\[', '\\]', '😄', ' ');
    fc.assert(fc.property(fc.array(atoms, { maxLength: 100 }), (atoms) => {
      const input = atoms.join('');
      let end = 0;
      for (const [start, stop] of customLatexRanges(input)) {
        expect(start).toBeGreaterThanOrEqual(end);
        expect(stop).toBeGreaterThan(start);
        expect(stop).toBeLessThanOrEqual(input.length);
        end = stop;
      }
    }), { seed: 193, numRuns: 1000 });
  });
});
