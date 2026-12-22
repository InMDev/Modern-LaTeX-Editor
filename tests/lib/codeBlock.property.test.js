import fc from 'fast-check';
import { expect, it } from 'vitest';
import { normalizeLatexForPdf } from '../../src/features/compiler/pdfDocument';
import { htmlToLatex, latexToHtml } from '../../src/lib/latex';
import { sanitizeEditorHtml } from '../../src/lib/sanitize';

const code = fc.array(fc.oneof(
  fc.string({ unit: 'grapheme', maxLength: 12 }),
  fc.constantFrom('\n', '\n\n\n', '  ', '\t', '&<b>"', '</textarea>', '😀', '$x$',
    '% comment', '\\textcolor{transparent}{text}', '\\mintinline{py}|a_b|',
    '\\begin{document}\nExample\n\\end{document}', '\\begin{verbatim}x\\end{verbatim}',
    '__PROTECTED_BLOCK_0__', '\uE000'),
), { maxLength: 16 }).map((parts) => parts.join(''));
const options = { seed: 20261222, numRuns: 200 };
const listing = (body) => `\\begin{lstlisting}[language=Python]\n${body}\n\\end{lstlisting}`;
const documentWith = (body) => `\\documentclass{article}\n\\begin{document}\n${body}\n\\end{document}`;

it('round-trips generated literal code and its neighbors through the sanitized visual editor', () => {
  fc.assert(fc.property(code, (body) => {
    const entry = listing(body);
    const wrapper = document.createElement('div');
    wrapper.innerHTML = sanitizeEditorHtml(latexToHtml(documentWith(`Before\n\n${entry}\n\nAfter`)));
    const textarea = wrapper.querySelector('.texure-code-input');
    expect(textarea.value).toBe(body);
    expect(wrapper.querySelector('.texure-code-lang').value).toBe('python');
    expect(htmlToLatex(wrapper)).toBe(`Before\n\n${entry}\n\nAfter`);
  }), options);
});

it('keeps generated code literal during PDF preparation', () => {
  fc.assert(fc.property(code, (body) => {
    const pdfSource = normalizeLatexForPdf(documentWith(listing(body)));
    expect(pdfSource).toContain(`\n${body}\n\\end{lstlisting}`);
  }), options);
});
