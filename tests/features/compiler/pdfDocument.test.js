import { describe, expect, it } from 'vitest';
import { normalizeLatexForPdf } from '../../../src/features/compiler/pdfDocument';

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
    expect(result).toContain('\\usepackage{listings}\n\\lstset{basicstyle=\\ttfamily');
    expect(result).toContain('\\begin{lstlisting}[language=python]\nprint(1)\n\\end{lstlisting}');
    expect(normalizeLatexForPdf(result)).toBe(result);
  });

  it('preserves existing listing styles and source without a document boundary', () => {
    const source = String.raw`\usepackage{listings}\lstset{basicstyle=\small}\begin{document}\begin{lstlisting}a\end{lstlisting}`;
    expect(normalizeLatexForPdf(source)).toBe(source);
    expect(normalizeLatexForPdf(String.raw`\begin{lstlisting}a\end{lstlisting}`)).toBe(String.raw`\begin{lstlisting}a\end{lstlisting}`);
  });

  it('preserves literal commands and document boundaries inside existing and converted listings', () => {
    const sample = String.raw`\begin{document}
\mintinline{py}|a_b|  \textcolor{transparent}{sample}
\end{document}`;
    const source = `\\begin{document}\n\\begin{minted}{JavaScript}\n${sample}\n\\end{minted}\n\\begin{verbatim}\n${sample}\n\\end{verbatim}\n\\textcolor{transparent}{After}\n\\end{document}`;
    const out = normalizeLatexForPdf(source);
    expect(out).toContain(`\\begin{lstlisting}[language=JavaScript]\n${sample}\n\\end{lstlisting}`);
    expect(out).toContain(`\\begin{verbatim}\n${sample}\n\\end{verbatim}\nAfter`);
    expect(normalizeLatexForPdf(out)).toBe(out);
  });

  it('converts inline minted with safe LaTeX escaping', () => {
    expect(normalizeLatexForPdf(String.raw`\mintinline{python}|a_b|`)).toBe(String.raw`\texttt{a\_b}`);
  });

  it('exports legacy C# listings and plain minted without changing their literal bodies', () => {
    const source = '\\begin{lstlisting}[language=[Sharp]C]\nvar a = 1;\n\\end{lstlisting}\n\\begin{minted}{text}\nx\n\\end{minted}';
    expect(normalizeLatexForPdf(source)).toBe('\\begin{lstlisting}[language={[Sharp]C}]\nvar a = 1;\n\\end{lstlisting}\n\\begin{lstlisting}\nx\n\\end{lstlisting}');
  });
});
