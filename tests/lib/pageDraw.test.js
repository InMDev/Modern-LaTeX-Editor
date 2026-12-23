import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { drawPage } from '../../src/lib/pageDraw';
import { latexToBlocks, latexToHtml, numberFootnotes } from '../../src/lib/latex';
import { sanitizeEditorHtml } from '../../src/lib/sanitize';

const tex = String.raw;
const page = () => document.createElement('div');
const fullDraw = source => {
  const root = page();
  root.innerHTML = sanitizeEditorHtml(latexToHtml(source));
  numberFootnotes(root);
  return root;
};
const draw = (root, source, last) => drawPage(root, latexToBlocks(source), last, numberFootnotes);

const pieces = [
  'Plain words', tex`\section{Title}`, tex`\textbf{bold} and \textit{slanted}`, tex`$a^2$ inline`, tex`\[ x^2 \]`,
  tex`\begin{itemize}\item one\item two\end{itemize}`, tex`\begin{center}middle\end{center}`, tex`Note\footnote{first} here`,
  tex`Fixed\footnote[7]{seven}`, tex`\begin{quote}said\end{quote}`, tex`\foo{custom}`, '% a comment', tex`\includegraphics[width=0.5\linewidth]{a.png}`,
  tex`\begin{lstlisting}` + '\ncode\n' + tex`\end{lstlisting}`, tex`\begin{multicols}{2}left` + '\n\n' + tex`right\end{multicols}`, tex`\newpage`,
  tex`\begin{tikzpicture}\draw (0,0) -- (1,1);\end{tikzpicture}`, tex`{\bf open`, '}', tex`\begin{itemize}\item`, tex`\end{itemize}`, '$', tex`\tiny small \textbf{x`,
  tex`a \[ y \] b`, tex`\href{https://a.example}{link}`, '<b>', tex`\begin{center}`, tex`\end{center}`, tex`\textbf{across`,
];
const documents = fc.array(fc.constantFrom(...pieces), { maxLength: 8 }).map(parts => parts.join('\n\n'));

describe('drawPage', () => {
  it('always gives the page that a full redraw gives, also after changes on the page', () => {
    fc.assert(fc.property(fc.array(fc.tuple(documents, fc.nat(), fc.constantFrom('none', 'text', 'attribute', 'remove', 'add', 'move', 'clear')),
      { minLength: 2, maxLength: 6 }), steps => {
      const root = page();
      let last = null;
      for (const [source, at, change] of steps) {
        last = draw(root, source, last);
        const full = fullDraw(source);
        expect(root.innerHTML).toBe(full.innerHTML);
        expect(root.childNodes.length).toBe(full.childNodes.length);
        const node = root.children[at % Math.max(1, root.children.length)];
        if (change === 'clear') root.innerHTML = '';
        if (change === 'add') root.insertAdjacentHTML('afterbegin', '<p>typed</p>loose text');
        if (!node) continue;
        if (change === 'text') node.append('typed');
        if (change === 'attribute') node.setAttribute('style', 'color: red');
        if (change === 'remove') node.remove();
        if (change === 'move') root.append(node);
      }
    }), { numRuns: 400 });
  }, 20_000);

  it('gives a full redraw for one edit anywhere in a document', () => {
    fc.assert(fc.property(fc.array(fc.constantFrom(...pieces), { minLength: 1, maxLength: 12 }), fc.nat(), fc.constantFrom(...pieces, null), (parts, at, piece) => {
      const root = page();
      const last = draw(root, parts.join('\n\n'), null);
      const next = parts.toSpliced(at % parts.length, piece === null ? 1 : at % 2, ...(piece === null ? [] : [piece])).join('\n\n');
      draw(root, next, last);
      expect(root.innerHTML).toBe(fullDraw(next).innerHTML);
    }), { numRuns: 400 });
  }, 20_000);

  it('leaves the other blocks of the page alone', () => {
    const root = page();
    const last = draw(root, 'one\n\ntwo\n\nthree', null);
    const [one, two, three] = root.children;
    draw(root, 'one\n\ntwo more\n\nthree', last);
    expect(Array.from(root.children)).toEqual([one, two, three]);
    expect(two.textContent).toBe('two more');
  });

  it('tells whether anything was drawn', () => {
    const root = page();
    const first = draw(root, 'one\n\ntwo', null);
    expect(first.changed).toBe(true);
    const same = draw(root, 'one\n\ntwo', first);
    expect(same.changed).toBe(false);
    expect(draw(root, 'one', same).changed).toBe(true);
  });
});
