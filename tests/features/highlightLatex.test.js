import { describe, expect, it } from 'vitest';
import { highlightLatex } from '../../src/features/source/highlightLatex';

const tokensOf = (source, type) => highlightLatex(source).filter((token) => token.type === type).map((token) => token.text);

describe('LaTeX source highlighting', () => {
  it('distinguishes commands, punctuation, environments and comments', () => {
    const source = String.raw`\section*{Costs \$5, up 10\%} % ignore \begin{align*} and $
\begin {itemize}
  \item Hi!
\end{itemize}`;
    expect(tokensOf(source, 'command')).toEqual(['\\section*', '\\$', '\\%', '\\begin', '\\item', '\\end']);
    expect(tokensOf(source, 'environment')).toEqual(['itemize', 'itemize']);
    expect(tokensOf(source, 'punctuation')).toEqual(['{', '}', '{', '}', '{', '}']);
    expect(tokensOf(source, 'comment')).toEqual(['% ignore \\begin{align*} and $']);
    expect(tokensOf(source, 'math')).toEqual([]);
  });

  it('resumes plain text after inline and display math, even across comments', () => {
    const source = String.raw`$x$ prose \(y\) prose $$z$$ prose \[w % \] ignored
+ 2\] prose
\begin{align*}a &= b\end{align*} done`;
    expect(tokensOf(source, 'math')).toEqual(['$x$', '\\(y\\)', '$$z$$', '\\[w ', '\n+ 2\\]', 'a ', '= b']);
    expect(tokensOf(source, 'text').at(-1)).toBe(' done');
  });

  it('keeps literal code from starting a comment or math span', () => {
    const source = String.raw`\verb*|$ % \alpha| \begin{verbatim}
$ \foo % <example>
\end{verbatim} after`;
    expect(tokensOf(source, 'literal')).toEqual(['\\verb*|$ % \\alpha|', '\n$ \\foo % <example>\n']);
    expect(tokensOf(source, 'comment')).toEqual([]);
    expect(tokensOf(source, 'math')).toEqual([]);
    expect(tokensOf(source, 'literal')).not.toContain(' after');
    expect(tokensOf('\\begin{minted}{js}\n% working draft', 'literal')).toEqual(['{js}\n% working draft']);
  });
});
