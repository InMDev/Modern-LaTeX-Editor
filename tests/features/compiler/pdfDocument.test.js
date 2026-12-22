import { describe, expect, it } from 'vitest';
import { normalizeLatexForPdf, pdfFilename } from '../../../src/features/compiler/pdfDocument';

describe('PDF source preparation', () => {
  it('leaves normal source unchanged and accepts empty input', () => {
    const source = String.raw`\documentclass{article}\begin{document}Hello\end{document}`;
    expect(normalizeLatexForPdf(source)).toBe(source);
    expect(normalizeLatexForPdf()).toBe('');
  });

  it('removes unsupported transparent wrappers without changing their text', () => {
    expect(normalizeLatexForPdf(String.raw`\colorbox{transparent}{a} \textcolor{transparent}{b}`)).toBe('a b');
  });

  it.each([
    [String.raw`\textcolor{#abc}{x}`, String.raw`\textcolor[HTML]{AABBCC}{x}`],
    [String.raw`\textcolor{#a1b2c3}{x}`, String.raw`\textcolor[HTML]{A1B2C3}{x}`],
    [String.raw`\colorbox{#def}{x}`, String.raw`\colorbox[HTML]{DDEEFF}{x}`],
    [String.raw`\colorbox{#d4e5f6}{x}`, String.raw`\colorbox[HTML]{D4E5F6}{x}`],
  ])('normalizes legacy hex color syntax: %s', (source, expected) => {
    expect(normalizeLatexForPdf(source)).toBe(expected);
  });

  it('converts minted blocks and supplies listings in the preamble once', () => {
    const source = '\\documentclass{article}\n\\usepackage{minted}\n\\begin{document}\n\\begin{minted}{python}\nprint(1)\n\\end{minted}\n\\end{document}';
    const result = normalizeLatexForPdf(source);
    expect(result).not.toContain('minted');
    expect(result).toContain('\\usepackage{listings}\n\\begin{document}');
    expect(result).toContain('\\begin{lstlisting}[language=python]\nprint(1)\n\\end{lstlisting}');
    expect(normalizeLatexForPdf(result)).toBe(result);
  });

  it('preserves a preexisting listings package and source without a document boundary', () => {
    const source = String.raw`\usepackage{listings}\begin{document}\begin{lstlisting}a\end{lstlisting}`;
    expect(normalizeLatexForPdf(source)).toBe(source);
    expect(normalizeLatexForPdf(String.raw`\begin{lstlisting}a\end{lstlisting}`)).toBe(String.raw`\begin{lstlisting}a\end{lstlisting}`);
  });

  it('converts inline minted with safe LaTeX escaping', () => {
    expect(normalizeLatexForPdf(String.raw`\mintinline{python}|a_b|`)).toBe(String.raw`\texttt{a\_b}`);
  });
});

describe('PDF filenames', () => {
  it.each([
    [undefined, 'document.pdf'],
    ['no title', 'document.pdf'],
    [String.raw`\title{A useful draft}`, 'A_useful_draft.pdf'],
    [String.raw`\title{}`, 'document.pdf'],
    [String.raw`\title{   }`, 'document.pdf'],
    [String.raw`\title{../bad:name}`, '_bad_name.pdf'],
  ])('uses a safe filename for %s', (source, expected) => {
    expect(pdfFilename(source)).toBe(expected);
  });

  it('limits the title portion to 60 characters', () => {
    expect(pdfFilename(`\\title{${'a'.repeat(100)}}`)).toBe(`${'a'.repeat(60)}.pdf`);
  });
});
