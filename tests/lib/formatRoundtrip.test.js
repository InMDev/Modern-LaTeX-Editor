import { describe, it, expect } from 'vitest';
import katex from 'katex';
import { latexToHtml, htmlToLatex } from '../../src/lib/latex';
import { sanitizeEditorHtml } from '../../src/lib/sanitize';

const doc = (body) => `\\documentclass{article}\n\\begin{document}\n${body}\n\\end{document}`;
const parse = (html) => {
  const t = document.createElement('template');
  t.innerHTML = html;
  return t.content;
};
const toDom = (latex) => parse(latexToHtml(latex));
const roundtrip = (latex) => htmlToLatex(latexToHtml(doc(latex)));
const SAMPLE = 'Format sample\n\nLeave this alone.';
const cumulativeMarginPx = (el) => {
  let total = 0;
  for (let node = el; node && node.style; node = node.parentNode) total += parseFloat(node.style.marginLeft || '0');
  return Math.round(total * 1000) / 1000;
};

describe('paragraph structure', () => {
  it('turns blank-line separated prose into separate paragraphs', () => {
    const root = toDom(doc(SAMPLE));
    const ps = Array.from(root.children).filter((el) => el.tagName === 'P');
    expect(ps.map((p) => p.textContent)).toEqual(['Format sample', 'Leave this alone.']);
    expect(Array.from(root.childNodes).some((n) => n.nodeType === 3 && n.textContent.trim())).toBe(false);
  });

  it('trims document boundary whitespace but keeps inner spacing', () => {
    const root = toDom(doc('  Alpha \\textbf{Beta} gamma  '));
    expect(root.firstElementChild.outerHTML).toBe('<p>Alpha <b>Beta</b> gamma</p>');
  });

  it('treats \\par as a paragraph break', () => {
    const root = toDom(doc('One\\par Two'));
    expect(Array.from(root.querySelectorAll('p')).map((p) => p.textContent)).toEqual(['One', 'Two']);
  });

  it('keeps headings, lists and blocks outside paragraphs', () => {
    const root = toDom(doc('\\section{Head}\nBody text\n\n\\begin{itemize}\n  \\item A\n\\end{itemize}\nAfter'));
    expect(Array.from(root.children).map((el) => el.tagName)).toEqual(['H1', 'P', 'UL', 'P']);
    expect(root.querySelector('p').textContent).toBe('Body text');
  });

  it('does not split protected display math or code blocks on blank lines', () => {
    const root = toDom(doc('Before\n\n\\[\na\n\nb\n\\]\n\n\\begin{lstlisting}\nx\n\ny\n\\end{lstlisting}\nAfter $q$ end'));
    expect(root.querySelectorAll('p > .math-block, p > .texure-codeblock')).toHaveLength(0);
    expect(decodeURIComponent(root.querySelector('.math-block').getAttribute('data-latex'))).toBe('\na\n\nb\n');
    expect(root.querySelector('textarea').value).toBe('x\n\ny');
    expect(root.querySelector('p:last-child .math-inline')).toBeTruthy();
    expect(root.querySelector('.katex')).toBeTruthy();
  });

  it('roundtrips paragraphs without merging them', () => {
    expect(roundtrip(SAMPLE)).toBe('Format sample\n\nLeave this alone.');
  });

  it('keeps explicit LaTeX line breaks across a roundtrip', () => {
    const html = latexToHtml(doc('Line one\\\\Line two'));
    expect(html).toContain('<br/>');
    expect(htmlToLatex(html)).toBe('Line one\\\\Line two');
  });

  it('drops editor-inserted trailing and empty-paragraph line breaks', () => {
    expect(htmlToLatex('<p>Text<br></p><p><br></p><p>More</p>')).toBe('Text\n\nMore');
    expect(htmlToLatex('<p>Text</p><br><p>More</p>')).toBe('Text\n\nMore');
  });
});

describe('inline formats', () => {
  it.each([
    ['textbf', 'b'],
    ['textit', 'i'],
    ['underline', 'u'],
  ])('%s roundtrips inside a paragraph', (cmd, tag) => {
    const root = toDom(doc(`\\${cmd}{Format sample}\n\nLeave this alone.`));
    expect(root.querySelector(`p > ${tag}`).textContent).toBe('Format sample');
    expect(roundtrip(`\\${cmd}{Format sample}\n\nLeave this alone.`)).toBe(`\\${cmd}{Format sample}\n\nLeave this alone.`);
  });

  it('parses nested formats with balanced braces', () => {
    const latex = '\\textbf{a \\textit{b \\underline{c}} d} \\textit{\\textbf{e}}';
    const root = toDom(doc(latex));
    expect(root.querySelector('p').innerHTML).toBe('<b>a <i>b <u>c</u></i> d</b> <i><b>e</b></i>');
    expect(roundtrip(latex)).toBe(latex);
  });

  it('keeps escaped braces inside formats', () => {
    const latex = '\\textbf{x \\{y\\} z}';
    expect(toDom(doc(latex)).querySelector('b').textContent).toBe('x {y} z');
    expect(roundtrip(latex)).toBe(latex);
  });

  it('maps font families to textsf, texttt and textrm', () => {
    const html = '<p><span style="font-family: sans-serif">A</span> <span style="font-family: monospace">B</span> <span style="font-family: serif">C</span></p>';
    expect(htmlToLatex(html)).toBe('\\textsf{A} \\texttt{B} \\textrm{C}');
    const root = toDom(doc('\\textsf{A} \\textrm{C} \\textsf{\\textrm{D}}'));
    const spans = root.querySelectorAll('span[style]');
    expect(spans[0].style.fontFamily).toBe('sans-serif');
    expect(spans[1].style.fontFamily).toBe('serif');
    expect(spans[3].textContent).toBe('D');
    expect(spans[3].style.fontFamily).toBe('serif');
  });

  it('reconstructs plain texttt as inline code with escaped characters intact', () => {
    const latex = '\\texttt{a\\{b\\}\\_c \\textbackslash{} \\& <tag>}';
    const code = toDom(doc(latex)).querySelector('code.texure-inline-code');
    expect(code.textContent).toBe('a{b}_c \\ & <tag>');
    expect(code.children).toHaveLength(0);
    expect(roundtrip(latex)).toBe(latex);
  });

  it('renders texttt with nested commands as a monospace span', () => {
    const root = toDom(doc('\\textsf{\\texttt{\\textbf{X}}}'));
    const mono = Array.from(root.querySelectorAll('span[style]')).find((s) => s.style.fontFamily === 'monospace');
    expect(mono.querySelector('b').textContent).toBe('X');
    expect(roundtrip('\\textsf{\\texttt{\\textbf{X}}}')).toBe('\\textsf{\\texttt{\\textbf{X}}}');
  });

  it('reconstructs nested fontsize groups', () => {
    const latex = '{\\fontsize{18pt}{21.6pt}\\selectfont {\\fontsize{12pt}{14.4pt}\\selectfont Format sample}}';
    const root = toDom(doc(latex));
    const spans = root.querySelectorAll('span');
    expect(spans[0].style.fontSize).toBe('18pt');
    expect(spans[1].style.fontSize).toBe('12pt');
    expect(spans[1].textContent).toBe('Format sample');
    expect(roundtrip(latex)).toBe(latex);
  });

  it('parses nested colors with balanced braces', () => {
    const root = toDom(doc('\\textcolor[HTML]{FF0000}{red \\textbf{bold}} after'));
    expect(root.querySelector('span[style]').innerHTML).toBe('red <b>bold</b>');
  });
});

describe('headings', () => {
  it.each([
    ['section', 'h1'],
    ['subsection', 'h2'],
    ['subsubsection', 'h3'],
    ['paragraph', 'h4'],
  ])('%s roundtrips as %s', (cmd, tag) => {
    const root = toDom(doc(`\\${cmd}{Format \\textbf{sample}}\n\nLeave this alone.`));
    expect(root.querySelector(tag).innerHTML).toBe('Format <b>sample</b>');
    expect(roundtrip(`\\${cmd}{Format sample}\n\nLeave this alone.`)).toBe(`\\${cmd}{Format sample}\n\nLeave this alone.`);
  });
});

describe('alignment', () => {
  it.each([
    ['flushleft', 'left'],
    ['center', 'center'],
    ['flushright', 'right'],
    ['justify', 'justify'],
  ])('%s styles the paragraph directly and roundtrips', (env, align) => {
    const latex = `\\begin{${env}}\nFormat sample\n\\end{${env}}\n\nLeave this alone.`;
    const root = toDom(doc(latex));
    const p = Array.from(root.querySelectorAll('p')).find((el) => el.textContent === 'Format sample');
    expect(p.parentNode).toBe(root);
    expect(p.style.textAlign).toBe(align);
    expect(root.lastElementChild.getAttribute('style')).toBeNull();
    expect(roundtrip(latex)).toBe(latex);
  });

  it('serializes text-align left from the editor', () => {
    expect(htmlToLatex('<p style="text-align: left">L</p>')).toBe('\\begin{flushleft}\nL\n\\end{flushleft}');
  });

  it('styles each paragraph and headings inside an alignment environment', () => {
    const root = toDom(doc('\\begin{center}\n\\section{H}\nA\n\nB\n\\end{center}'));
    expect(root.querySelector('h1').style.textAlign).toBe('center');
    expect(Array.from(root.querySelectorAll('p')).map((p) => p.style.textAlign)).toEqual(['center', 'center']);
  });
});

describe('indentation', () => {
  it('roundtrips Tab-indented paragraphs as leftskip blocks', () => {
    const latex = htmlToLatex('<p style="margin-left: 24px">Format sample</p><p>Leave this alone.</p>');
    expect(latex).toBe('{\\leftskip=18pt\\relax\nFormat sample\n\\par}\n\nLeave this alone.');
    const root = toDom(doc(latex));
    expect(root.firstElementChild.style.marginLeft).toBe('24px');
    expect(root.firstElementChild.textContent.trim()).toBe('Format sample');
    expect(htmlToLatex(latexToHtml(doc(latex)))).toBe(latex);
  });

  it('roundtrips list-item indentation without changing adjacent items', () => {
    const latex = htmlToLatex('<ul><li style="margin-left: 24px">One</li><li>Two</li></ul>');
    expect(latex).toContain('\\leftskip=18pt');
    const items = toDom(doc(latex)).querySelectorAll('li');
    expect(items).toHaveLength(2);
    expect(items[0].style.marginLeft).toBe('24px');
    expect(items[0].textContent).toBe('One');
    expect(items[1].style.marginLeft).toBe('');
    expect(htmlToLatex(latexToHtml(doc(latex)))).toBe(latex);
  });

  it('keeps alignment and indentation together', () => {
    const latex = htmlToLatex('<p style="text-align: center; margin-left: 24px">C</p>');
    const p = toDom(doc(latex)).querySelector('p');
    expect(p.style.textAlign).toBe('center');
    expect(p.style.marginLeft).toBe('24px');
    expect(htmlToLatex(latexToHtml(doc(latex)))).toBe(latex);
  });

  it.each(['h1', 'h2', 'h3', 'h4'])('roundtrips indented %s', (tag) => {
    const latex = htmlToLatex(`<${tag} style="margin-left: 48px">X</${tag}>`);
    expect(latex).toContain('\\leftskip=36pt');
    const el = toDom(doc(latex)).querySelector(tag);
    expect(el.style.marginLeft).toBe('48px');
    expect(htmlToLatex(latexToHtml(doc(latex)))).toBe(latex);
  });

  it('indents a quote inside its environment, which resets an indent from outside', () => {
    const latex = htmlToLatex('<blockquote style="margin-left: 48px">X</blockquote>');
    expect(latex).toBe('\\begin{quote}\n{\\leftskip=36pt\\relax\nX\n\\par}\n\\end{quote}');
    expect(toDom(doc(latex)).querySelector('blockquote p').style.marginLeft).toBe('48px');
    expect(htmlToLatex(latexToHtml(doc(latex)))).toBe(latex);
    // Documents saved with the older spelling still show their indent, and the next edit makes it work in the PDF.
    expect(htmlToLatex(latexToHtml(doc('{\\leftskip=36pt\\relax\n\\begin{quote}\nX\n\\end{quote}\n\\par}')))).toBe(latex);
  });
});

describe('safety', () => {
  it('does not turn raw HTML in LaTeX text into elements', () => {
    const root = toDom(doc('<img src=x onerror=alert(1)> <script>alert(1)</script> \\textbf{<b>x</b>} a & b "q"'));
    expect(root.querySelector('img, script')).toBeNull();
    expect(root.querySelector('b').textContent).toBe('<b>x</b>');
    expect(root.textContent).toContain('<script>alert(1)</script>');
    expect(root.textContent).toContain('a & b "q"');
  });

  it('cannot break out of href attributes', () => {
    const a = toDom(doc('\\href{https://e.com/" onclick="x}{L}')).querySelector('a');
    expect(a.getAttribute('onclick')).toBeNull();
    expect(a.getAttribute('href')).toBe('https://e.com/" onclick="x');
  });

  it('keeps math rendering intact next to escaped text', () => {
    const html = latexToHtml(doc('x < y and $a<b$'));
    expect(html).toContain('x &lt; y');
    expect(decodeURIComponent(parse(html).querySelector('.math-inline').getAttribute('data-latex'))).toBe('a<b');
    expect(html).toContain(katex.renderToString('a<b', { throwOnError: false }).slice(0, 20));
  });
});

describe('checkbox lists', () => {
  it('gives every task item a checkbox and roundtrips', () => {
    const latex = '\\begin{itemize}\n  \\item[$\\square$] One\n  \\item[$\\square$] Two\n\\end{itemize}';
    const items = toDom(doc(latex)).querySelectorAll('ul > li');
    expect(Array.from(items).map((li) => [!!li.querySelector('input[type="checkbox"]'), li.textContent.trim()])).toEqual([[true, 'One'], [true, 'Two']]);
    expect(roundtrip(latex)).toBe(latex);
  });
});

describe('converter regressions', () => {
  const hasPlaceholder = (html) => /__PROTECTED_BLOCK_\d+__/.test(html);

  it('keeps indented checklist item content, checkbox and indentation', () => {
    const latex = htmlToLatex('<ul style="list-style-type: none;"><li style="margin-left: 24px"><input type="checkbox" disabled> One</li><li><input type="checkbox" disabled> Two</li></ul>');
    expect(latex).toContain('\\leftskip=18pt');
    const html = latexToHtml(doc(latex));
    expect(hasPlaceholder(html)).toBe(false);
    const items = parse(html).querySelectorAll('ul > li');
    expect(Array.from(items).map((li) => [!!li.querySelector('input[type="checkbox"]'), li.textContent.trim(), li.style.marginLeft]))
      .toEqual([[true, 'One', '24px'], [true, 'Two', '']]);
    expect(htmlToLatex(html)).toBe(latex);
  });

  it('formats checklist item content instead of showing raw LaTeX', () => {
    const latex = '\\begin{itemize}\n  \\item[$\\square$] \\textbf{One} a\\_b\n\\end{itemize}';
    const li = toDom(doc(latex)).querySelector('li');
    expect(li.querySelector('b').textContent).toBe('One');
    expect(li.textContent.trim()).toBe('One a_b');
    expect(roundtrip(latex)).toBe(latex);
  });

  it('does not move indentation across list items', () => {
    const latex = '\\begin{itemize}\n  \\item {\\leftskip=18pt\\relax\nA\n\\par} text\n  \\item {\\leftskip=36pt\\relax\nB\n\\par}\n\\end{itemize}';
    const items = toDom(doc(latex)).querySelectorAll('ul > li');
    expect(items).toHaveLength(2);
    expect(items[0].textContent).toContain('A');
    expect(items[0].textContent).toContain('text');
    expect(items[0].textContent).not.toContain('B');
    expect(items[1].style.marginLeft).toBe('48px');
    expect(items[1].textContent).toBe('B');
  });

  it('keeps math inside texttt instead of leaking a placeholder', () => {
    const latex = '\\texttt{a $x$ b}';
    const html = latexToHtml(doc(latex));
    expect(hasPlaceholder(html)).toBe(false);
    const root = parse(html);
    expect(root.querySelector('code.texure-inline-code')).toBeNull();
    expect(decodeURIComponent(root.querySelector('.math-inline').getAttribute('data-latex'))).toBe('x');
    expect(roundtrip(latex)).toBe(latex);
  });

  it('keeps outer alignment around a nested differing alignment', () => {
    const latex = '\\begin{center}\nA\n\n\\begin{flushright}\nB\n\\end{flushright}\n\nC\n\\end{center}';
    const html = latexToHtml(doc(latex));
    expect(html).not.toContain('\\begin');
    expect(html).not.toContain('\\end');
    const ps = Array.from(parse(html).querySelectorAll('p'));
    expect(ps.map((p) => [p.textContent, p.style.textAlign])).toEqual([['A', 'center'], ['B', 'right'], ['C', 'center']]);
    const again = Array.from(toDom(doc(htmlToLatex(html))).querySelectorAll('p'));
    expect(again.map((p) => [p.textContent, p.style.textAlign])).toEqual([['A', 'center'], ['B', 'right'], ['C', 'center']]);
  });

  it('splits CRLF blank-line paragraphs', () => {
    const root = toDom(doc('Alpha\r\n\r\nBeta').replace(/\n/g, '\r\n'));
    expect(Array.from(root.querySelectorAll('p')).map((p) => p.textContent)).toEqual(['Alpha', 'Beta']);
  });
});

describe('nested indentation', () => {
  const NESTED = '<div style="margin-left: 24px"><p>A</p><p style="margin-left: 24px">B</p><p>C</p></div><p>D</p>';

  it('keeps every paragraph of an indented container with a nested Tab-indented paragraph', () => {
    const latex = htmlToLatex(NESTED);
    const html = latexToHtml(doc(latex));
    expect(html).not.toMatch(/__PROTECTED_BLOCK_\d+__|\\leftskip|\\par/);
    const root = parse(html);
    const outer = root.firstElementChild;
    expect(outer.style.marginLeft).toBe('24px');
    expect(outer.textContent.replace(/\s+/g, '')).toBe('ABC');
    const nested = Array.from(outer.querySelectorAll('[style*="margin-left"]'));
    expect(nested.map((el) => [el.textContent.trim(), el.style.marginLeft])).toEqual([['B', '24px']]);
    expect(root.lastElementChild.textContent).toBe('D');
    expect(root.lastElementChild.style.marginLeft).toBe('');
    expect(htmlToLatex(html)).toBe(latex);
  });

  it('parses doubly nested leftskip source by brace matching', () => {
    const latex = '{\\leftskip=18pt\\relax\nA\n\n{\\leftskip=36pt\\relax\nB {x} \\{y\n\\par}\n\nC\n\\par}\n\nD';
    const root = toDom(doc(latex));
    expect(root.textContent).not.toMatch(/leftskip|\\par|__PROTECTED/);
    const outer = root.firstElementChild;
    expect(outer.style.marginLeft).toBe('24px');
    // \leftskip=36pt is absolute; CSS margins add up, so the inner block carries the 18pt (24px) beyond its parent.
    const inner = outer.querySelector('[style*="margin-left: 24px"]');
    expect(inner.textContent.trim()).toBe('B {x} {y');
    expect(cumulativeMarginPx(inner)).toBe(48);
    expect(inner.closest('[contenteditable="false"]')).toBeNull();
    expect(outer.textContent.replace(/\s+/g, '')).toBe('AB{x}{yC');
    expect(root.lastElementChild.textContent).toBe('D');
  });

  it('ignores unbalanced braces inside code within an indented block', () => {
    const latex = '{\\leftskip=18pt\\relax\nA\n\n{\\leftskip=36pt\\relax\nB\n\\par}\n\n\\begin{verbatim}\nif (x) {\n\\par}\n\\end{verbatim}\n\nC\n\\par}\n\nD';
    const root = toDom(doc(latex));
    const outer = root.firstElementChild;
    expect(outer.style.marginLeft).toBe('24px');
    expect(outer.querySelector('textarea').value).toBe('if (x) {\n\\par}');
    const inner = outer.querySelector('[style*="margin-left: 24px"]');
    expect(inner.textContent.trim()).toBe('B');
    expect(cumulativeMarginPx(inner)).toBe(48);
    expect(outer.textContent).toContain('C');
    expect(root.textContent).not.toMatch(/leftskip|__PROTECTED/);
    expect(root.lastElementChild.textContent).toBe('D');
  });

  it('leaves leftskip text inside code untouched', () => {
    const code = '{\\leftskip=18pt\\relax\nX\n\\par}';
    const root = toDom(doc(`\\begin{lstlisting}\n${code}\n\\end{lstlisting}\n\n\\begin{verbatim}\n${code}\n\\end{verbatim}\n\nAfter`));
    expect(Array.from(root.querySelectorAll('textarea')).map((t) => t.value)).toEqual([code, code]);
    expect(root.querySelector('[style*="margin-left"]')).toBeNull();
    expect(root.lastElementChild.textContent).toBe('After');
  });

  it('leaves leftskip text inside inline minted untouched', () => {
    const code = toDom(doc('A \\mintinline{latex}|{\\leftskip=18pt\\relax X\\par}| B')).querySelector('code.texure-inline-code');
    expect(code.textContent).toBe('{\\leftskip=18pt\\relax X\\par}');
  });

  it('ignores braces in inline minted within an indented block', () => {
    const root = toDom(doc('{\\leftskip=18pt\\relax\nA \\mintinline{js}|f() {| B\n\\par}\n\nD'));
    expect(root.firstElementChild.style.marginLeft).toBe('24px');
    expect(root.firstElementChild.querySelector('code').textContent).toBe('f() {');
    expect(root.textContent).not.toMatch(/leftskip/);
    expect(root.lastElementChild.textContent).toBe('D');
  });

  it('leaves an unbalanced leftskip group as text without losing content', () => {
    const root = toDom(doc('{\\leftskip=18pt\\relax\nA\n\\par\n\nB'));
    expect(root.textContent).toContain('A');
    expect(root.textContent).toContain('B');
  });
});

describe('weight and slant resets inside bold or italic', () => {
  const serialize = (html) => htmlToLatex(html);
  const twice = (html) => htmlToLatex(latexToHtml(doc(htmlToLatex(html))));

  it.each([
    ['h1', 'section'], ['h2', 'subsection'], ['h3', 'subsubsection'], ['h4', 'paragraph'],
  ])('writes a normal-weight span inside %s as textmd', (tag, cmd) => {
    expect(serialize(`<${tag}>Format <span style="font-weight: normal;">sample</span></${tag}>`))
      .toBe(`\\${cmd}{Format \\textmd{sample}}`);
  });

  it.each(['normal', '400', '500'])('writes weight %s inside b, strong or a bold span as textmd', (weight) => {
    for (const open of ['<b>', '<strong>', '<span style="font-weight: bold">']) {
      const close = open.startsWith('<span') ? '</span>' : `</${open.slice(1)}`;
      const tex = serialize(`<p>${open}x <span style="font-weight: ${weight}">off</span> y${close}</p>`);
      expect(tex).toBe('\\textbf{x \\textmd{off} y}');
    }
  });

  it('writes upright text inside italic as textup', () => {
    expect(serialize('<p><i>x <span style="font-style: normal">up</span> y</i></p>')).toBe('\\textit{x \\textup{up} y}');
    expect(serialize('<p><em>x <span style="font-style: normal">up</span></em></p>')).toBe('\\textit{x \\textup{up}}');
  });

  it('treats h4 like LaTeX \\paragraph: upright, so only italic spans are written', () => {
    expect(serialize('<h4>A <span style="font-style: normal">b</span></h4>')).toBe('\\paragraph{A b}');
    expect(serialize('<h4>A <span style="font-style: italic">b</span></h4>')).toBe('\\paragraph{A \\textit{b}}');
  });

  it('does not wrap a bold list item around its nested list', () => {
    const tex = serialize('<ul><li style="font-weight: bold">A<ul><li>B</li></ul></li></ul>');
    // The item's bold is dropped rather than wrapping a list in \textbf; nested-list parsing is covered elsewhere.
    expect(tex).toBe(serialize('<ul><li>A<ul><li>B</li></ul></li></ul>'));
    expect(tex).not.toMatch(/\\textbf/);
  });

  it('does not wrap styled inline content around display math or a code block', () => {
    for (const inner of [
      '<div class="math-block" data-latex="x"></div>',
      '<div class="texure-codeblock" data-texure-code-lang="text" data-texure-code="y"></div>',
    ]) {
      const tex = serialize(`<div style="font-weight: bold">a ${inner}</div>`);
      expect(tex).not.toMatch(/\\textbf/);
    }
  });

  it('lets an explicit normal weight on b override its tag for nested bold', () => {
    expect(serialize('<p><b style="font-weight: normal">a <span style="font-weight: bold">x</span></b></p>'))
      .toBe('\\textbf{\\textmd{a \\textbf{x}}}');
    expect(serialize('<p><i style="font-style: normal">a <span style="font-style: italic">x</span></i></p>'))
      .toBe('\\textit{\\textup{a \\textit{x}}}');
  });

  it('does not add a reset where nothing is bold or italic', () => {
    expect(serialize('<p>x <span style="font-weight: normal; font-style: normal">plain</span></p>')).toBe('x plain');
  });

  it('does not repeat a reset already applied by an ancestor', () => {
    expect(serialize('<h1>a <span style="font-weight: normal">b <span style="font-weight: 400">c</span></span></h1>'))
      .toBe('\\section{a \\textmd{b c}}');
  });

  it('re-bolds inside a reset and resets again inside that', () => {
    expect(serialize('<p><b>a <span style="font-weight: normal">b <b>c <span style="font-weight: normal">d</span></b></span></b></p>'))
      .toBe('\\textbf{a \\textmd{b \\textbf{c \\textmd{d}}}}');
  });

  it('combines weight and slant resets on one span', () => {
    expect(serialize('<p><b><i>a <span style="font-weight: normal; font-style: normal">b</span></i></b></p>'))
      .toBe('\\textbf{\\textit{a \\textup{\\textmd{b}}}}');
  });

  it('parses textmd and textup back to explicit normal spans', () => {
    const root = toDom(doc('\\section{Format \\textmd{sample}}\n\n\\textit{x \\textup{up}}'));
    expect(root.querySelector('h1 span').getAttribute('style')).toBe('font-weight: normal');
    expect(root.querySelector('i span').getAttribute('style')).toBe('font-style: normal');
  });

  it.each([
    '\\section{Format \\textmd{sample}}',
    '\\subsection{A \\textmd{b} c}',
    '\\textbf{x \\textmd{off} y}',
    '\\textit{x \\textup{up} y}',
    '\\textbf{a \\textmd{b \\textbf{c}}}',
  ])('round-trips %s unchanged', (tex) => {
    expect(roundtrip(tex)).toBe(tex);
    expect(twice(latexToHtml(doc(tex)))).toBe(tex);
  });

  it('drops an empty or whitespace-only reset', () => {
    expect(roundtrip('\\textbf{a\\textmd{} b}')).toBe('\\textbf{a b}');
    // TeX collapses the remaining double space.
    expect(roundtrip('\\textit{a \\textup{ } b}')).toMatch(/^\\textit\{a +b\}$/);
  });
});

describe('nested lists', () => {
  const items = (root) => Array.from(root.querySelectorAll('li')).map((li) => li.firstChild.textContent.trim());

  it.each([
    ['itemize in itemize', '\\begin{itemize}\n  \\item A\n\\begin{itemize}\n  \\item B\n\\end{itemize}\n  \\item C\n\\end{itemize}', ['UL', 'UL']],
    ['enumerate in itemize', '\\begin{itemize}\n  \\item A\n\\begin{enumerate}\n  \\item B\n\\end{enumerate}\n  \\item C\n\\end{itemize}', ['UL', 'OL']],
    ['itemize in enumerate', '\\begin{enumerate}\n  \\item A\n\\begin{itemize}\n  \\item B\n\\end{itemize}\n  \\item C\n\\end{enumerate}', ['OL', 'UL']],
  ])('parses %s with the inner list inside the first item', (_, tex, tags) => {
    const root = toDom(doc(tex));
    expect(items(root)).toEqual(['A', 'B', 'C']);
    expect(root.querySelector('li > ul, li > ol')?.tagName).toBe(tags[1]);
    expect(root.firstElementChild.tagName).toBe(tags[0]);
    expect(root.firstElementChild.children).toHaveLength(2);
    expect(root.textContent).not.toMatch(/\\begin|\\end|\\item/);
  });

  it('keeps a three-level list and item formatting through two round trips', () => {
    const tex = '\\begin{itemize}\n  \\item \\textit{A}\n\\begin{enumerate}\n  \\item \\textbf{B}\n\\begin{itemize}\n  \\item C\n\\end{itemize}\n\\end{enumerate}\n\\end{itemize}';
    const once = roundtrip(tex);
    expect(roundtrip(once)).toBe(once);
    const root = toDom(doc(once));
    expect(items(root)).toEqual(['A', 'B', 'C']);
    expect(root.querySelector('li > i')?.textContent).toBe('A');
    expect(root.querySelector('ol b')?.textContent).toBe('B');
    expect(root.querySelectorAll('ul ol ul li')).toHaveLength(1);
  });

  it('does not add an item when an italic item is followed by a nested numbered list', () => {
    const html = '<ul><li><i>A</i><ol><li>B</li></ol></li><li>C</li></ul>';
    const root = toDom(doc(htmlToLatex(html)));
    expect(root.querySelectorAll('ul > li')).toHaveLength(2);
    expect(root.querySelectorAll('ol > li')).toHaveLength(1);
    expect(items(root)).toEqual(['A', 'B', 'C']);
  });

  it('keeps a flat checklist and a flat list unchanged', () => {
    for (const tex of [
      '\\begin{itemize}\n  \\item[$\\square$] Task\n\\end{itemize}',
      '\\begin{enumerate}\n  \\item One\n  \\item Two\n\\end{enumerate}',
    ]) expect(roundtrip(tex)).toBe(tex);
  });

  it('keeps an indented nested item indented', () => {
    const tex = '\\begin{itemize}\n  \\item A\n\\begin{itemize}\n  \\item {\\leftskip=18pt\\relax\nB\n\\par}\n\\end{itemize}\n\\end{itemize}';
    const root = toDom(doc(tex));
    expect(root.querySelector('li li').getAttribute('style')).toContain('margin-left');
    expect(roundtrip(roundtrip(tex))).toBe(roundtrip(tex));
  });
});

describe('nested checklists', () => {
  const stable = (tex) => {
    const once = roundtrip(tex);
    expect(roundtrip(once)).toBe(once);
    return once;
  };

  it('keeps a plain outer item plain when its nested list is a checklist', () => {
    const tex = '\\begin{itemize}\n  \\item A\n\\begin{itemize}\n  \\item[$\\square$] T\n\\end{itemize}\n  \\item C\n\\end{itemize}';
    const once = stable(tex);
    expect(once).toMatch(/\\item A/);
    expect(once).toMatch(/\\item C/);
    expect(once.match(/\\item\[\$\\square\$\]/g)).toHaveLength(1);
    const root = toDom(doc(once));
    expect(root.querySelectorAll('input[type="checkbox"]')).toHaveLength(1);
    expect(root.querySelector('li li > input[type="checkbox"]')).not.toBeNull();
  });

  it('keeps a checklist nested in a checklist', () => {
    const tex = '\\begin{itemize}\n  \\item[$\\square$] A\n\\begin{itemize}\n  \\item[$\\square$] B\n\\end{itemize}\n\\end{itemize}';
    const once = stable(tex);
    expect(once.match(/\\item\[\$\\square\$\]/g)).toHaveLength(2);
    expect(toDom(doc(once)).querySelectorAll('input[type="checkbox"]')).toHaveLength(2);
  });

  it('keeps a checklist nested in a numbered list', () => {
    const tex = '\\begin{enumerate}\n  \\item One\n\\begin{itemize}\n  \\item[$\\square$] T\n\\end{itemize}\n\\end{enumerate}';
    const once = stable(tex);
    expect(once).toMatch(/\\item One/);
    expect(once.match(/\\item\[\$\\square\$\]/g)).toHaveLength(1);
  });

  it('serializes a checkbox only for the item that owns it', () => {
    const tex = htmlToLatex('<ul><li>A<ul style="list-style-type: none;"><li><input type="checkbox" disabled> T</li></ul></li></ul>');
    expect(tex).toMatch(/^\\begin\{itemize\}\n {2}\\item A/);
    expect(tex.match(/\\item\[\$\\square\$\]/g)).toHaveLength(1);
  });
});

describe('checkbox markers outside list items', () => {
  const marker = '\\item[$\\square$]';
  it.each([
    ['verb', `Use \\verb|${marker}| here`],
    ['a comment', `Text\n% ${marker} todo\nMore`],
  ])('leaves a marker inside %s as written', (_, body) => {
    const html = latexToHtml(doc(body));
    expect(html).not.toMatch(/type="checkbox"/);
  });

  it('does not put a checkbox placeholder inside inline math', () => {
    const html = latexToHtml(doc(`Math $a ${marker} b$ end`));
    expect(html).not.toMatch(/__PROTECTED_BLOCK_|type="checkbox"/);
  });

  it('still converts a marker after an escaped percent on the same line', () => {
    const html = latexToHtml(doc(`\\begin{itemize}\n  ${marker} 50\\% done\n  ${marker} next\n\\end{itemize}`));
    expect(html.match(/type="checkbox"/g)).toHaveLength(2);
  });
});

describe('serializer performance', () => {
  it('serializes deeply nested unstyled lists in linear-ish time', () => {
    const depth = 400;
    const html = `${'<ul><li>x'.repeat(depth)}${'</li></ul>'.repeat(depth)}`;
    const start = performance.now();
    const tex = htmlToLatex(html);
    expect(performance.now() - start).toBeLessThan(1500);
    expect(tex.match(/\\begin\{itemize\}/g)).toHaveLength(depth);
  });
});

describe('checkbox markers inside checklist items', () => {
  it('keeps a literal item command inside verb in a plain list as one item', () => {
    const root = toDom(doc('\\begin{itemize}\n  \\item Use \\verb|\\item| here\n  \\item Two\n\\end{itemize}'));
    expect(root.querySelectorAll('li')).toHaveLength(2);
  });

  const marker = '\\item[$\\square$]';
  const list = (second) => `\\begin{itemize}\n  ${marker} First\n  ${marker} ${second}\n\\end{itemize}`;
  const items = (root) => Array.from(root.querySelectorAll('li')).map((li) => li.textContent);
  it.each([
    ['verb', `Use \\verb|${marker}| here`, (root) => expect(items(root)[1]).toMatch(/verb\|\\item\[/)],
    ['a comment', `Note % ${marker} later\n`, (root) => expect(items(root)[1]).toMatch(/% \\item\[/)],
    ['display math', `Show \\[ ${marker} \\] it`, (root) => {
      expect(decodeURIComponent(root.querySelector('.math-block').getAttribute('data-latex'))).toBe(` ${marker} `);
    }],
    ['display math between other symbols', `Show \\[ a ${marker} b \\] it`, (root) => {
      expect(root.querySelectorAll('.math-block')).toHaveLength(1);
      expect(decodeURIComponent(root.querySelector('.math-block').getAttribute('data-latex'))).toBe(` a ${marker} b `);
      expect(items(root)[1]).toContain('Show');
      expect(items(root)[1]).toContain('it');
    }],
    ['inline math beside verb', `Has $x$ and \\verb|${marker}| code`, (root) => {
      expect(root.querySelector('.math-inline').getAttribute('data-latex')).toBe('x');
      expect(items(root)[1]).toMatch(/verb\|\\item\[/);
    }],
  ])('keeps a literal marker inside %s as written and not as an item', (_, second, check) => {
    const html = latexToHtml(doc(list(second)));
    const root = parse(html);
    expect(root.querySelectorAll('li')).toHaveLength(2);
    expect(root.querySelectorAll('input[type="checkbox"]')).toHaveLength(2);
    expect(html).not.toMatch(/__PROTECTED_BLOCK_/);
    expect(items(root)[0]).toContain('First');
    check(root);
  });

  // Nested dollars make this input invalid TeX, so only robustness is asserted.
  it('does not leak placeholders for a marker nested in inline math', () => {
    const html = latexToHtml(doc(list(`Odd $a ${marker} b$ end`)));
    expect(html).not.toMatch(/__PROTECTED_BLOCK_/);
    expect(parse(html).textContent).toContain('First');
  });

  // TeX expands commands in a \texttt argument, so such a marker really starts an item; only text must survive.
  it('keeps the text around a marker inside texttt without leaking placeholders', () => {
    const html = latexToHtml(doc(list(`See \\texttt{${marker}} there`)));
    expect(html).not.toMatch(/__PROTECTED_BLOCK_/);
    const text = parse(html).textContent;
    expect(text).toContain('See');
    expect(text).toContain('there');
  });
});

describe('display math round trip idempotency', () => {
  const cycle = (src, n) => {
    const outs = [];
    let cur = src;
    for (let k = 0; k < n; k += 1) {
      cur = roundtrip(cur);
      outs.push(cur);
    }
    return outs;
  };
  const blockLatex = (src) => Array.from(toDom(doc(src)).querySelectorAll('.math-block'))
    .map((el) => decodeURIComponent(el.getAttribute('data-latex')));

  it.each([
    ['multi-line brackets', 'Before\n\n\\[\nx^2\n\\]\n\nAfter'],
    ['single-line brackets', 'Before\n\\[ x^2 \\]\nAfter'],
    ['double dollars', 'A $$ y $$ B'],
    ['inner blank line', '\\[\na\n\nb\n\\]'],
    ['several boundary blank lines', '\\[\n\n\nx\n\n\n\\]'],
    ['mixed inline and display', 'Text $a + b$ and\n\\[\n c \\\\ d \n\\]\nthen $$ e $$ end $f$.'],
  ])('keeps %s stable over repeated source to visual to source cycles', (_, src) => {
    const [first, ...rest] = cycle(src, 5);
    rest.forEach((out) => expect(out).toBe(first));
    expect(blockLatex(first)).toEqual(blockLatex(src).map((m) => m.replace(/^\n/, '').replace(/\n$/, '')).map((m) => `\n${m}\n`));
  });

  it('keeps multi-line display math source byte for byte', () => {
    expect(roundtrip('\\[\nx^2\n\\]').trim()).toBe('\\[\nx^2\n\\]');
  });

  it('preserves an inner blank line and spacing exactly', () => {
    const src = '\\[\n  a  +  b\n\n  c \n\\]';
    expect(blockLatex(src)).toEqual(['\n  a  +  b\n\n  c \n']);
    expect(roundtrip(src).trim()).toBe(src);
  });

  it('keeps several boundary blank lines without growing or shrinking', () => {
    const src = '\\[\n\n\nx\n\n\n\\]';
    cycle(src, 4).forEach((out) => {
      expect(out.trim()).toBe(src);
      expect(blockLatex(out)).toEqual(['\n\n\nx\n\n\n']);
    });
  });

  it('keeps single-line spaces after the first normalisation', () => {
    const out = roundtrip('\\[ x^2 \\]').trim();
    expect(out).toBe('\\[\n x^2 \n\\]');
    expect(blockLatex(out)).toEqual(['\n x^2 \n']);
  });

  it('keeps inline math exact beside display math', () => {
    const out = cycle('Text $a + b$ and\n\\[\n c \\\\ d \n\\]\nend $f$.', 3).pop();
    const root = toDom(doc(out));
    expect(Array.from(root.querySelectorAll('.math-inline')).map((el) => decodeURIComponent(el.getAttribute('data-latex')))).toEqual(['a + b', 'f']);
    expect(out).toContain('\\[\n c \\\\ d \n\\]');
  });

  it('wraps freshly inserted display math without boundary newlines', () => {
    const html = '<div class="math-block" data-latex="E%3Dmc%5E2"></div>';
    expect(htmlToLatex(html).trim()).toBe('\\[\nE=mc^2\n\\]');
  });
});

describe('private-use characters next to display math', () => {
  const pua = '\uE000';
  it.each([
    ['prose', `Mark ${pua} here\n\n\\[\na\n\n\nb\n\\]`],
    ['math', `\\[\nx ${pua}\n\n\ny\n\\]\n\nInline $${pua}$ too`],
    ['code', `\\begin{lstlisting}\n${pua} code\n\\end{lstlisting}\n\n\\[\na\n\n\nb\n\\]`],
    ['several private-use code points', `P ${pua}\uE001\uE002 q\n\n\\[\nm \uE001\n\n\nn\n\\]`],
  ])('keeps a literal private-use character in %s', (_, src) => {
    const out = roundtrip(src);
    const count = (s) => (s.match(/[\uE000-\uF8FF]/g) || []).length;
    expect(count(out)).toBe(count(src));
    expect(out).toMatch(/\n\n\n/);
    expect(roundtrip(out)).toBe(out);
  });
});

describe('private-use literals in serialized html', () => {
  const pua = '\uE000\uE001';
  const multiline = (latex) => `<div class="math-block" data-latex="${encodeURIComponent(latex)}"></div>`;
  it.each([
    ['text', `<p>Mark ${pua} here</p>`, `Mark ${pua} here`],
    ['encoded data-latex math', multiline(`x ${pua}\n\n\ny`), `\\[\nx ${pua}\n\n\ny\n\\]`],
    ['math textarea', `<div class="math-block"><textarea>a\n\n\n${pua}</textarea></div>`, `\\[\na\n\n\n${pua}\n\\]`],
    ['code textarea', `<div class="texure-codeblock" data-texure-code-lang="text"><textarea>${pua} code</textarea></div>`, `${pua} code`],
    ['url', `<p><a href="https://example.com/${pua}">link</a></p>`, pua],
  ])('keeps a literal in %s next to multi-line display math', (_, html, expected) => {
    const out = htmlToLatex(`${html}${multiline('m\n\n\nn')}`);
    expect(out).toContain(expected);
    expect(out).toContain('\\[\nm\n\n\nn\n\\]');
  });

  it('keeps every private-use code point in prose and math', () => {
    const all = Array.from({ length: 0xF8FF - 0xE000 + 1 }, (_, i) => String.fromCharCode(0xE000 + i)).join('');
    const out = htmlToLatex(`<p>${all}</p>${multiline(`${all}\n\n\n${all}`)}`);
    expect(out).toBe(`${all}\n\n\\[\n${all}\n\n\n${all}\n\\]`);
  });

  it('handles many separate private-use runs without exceeding argument limits', () => {
    const runs = Array.from({ length: 100000 }, (_, i) => '\uE000'.repeat((i % 3) + 1)).join('x');
    const out = htmlToLatex(`<p>${runs}</p>${multiline('a\n\n\nb')}`);
    expect(out).toBe(`${runs}\n\n\\[\na\n\n\nb\n\\]`);
  }, 20000);

  it('keeps adjacent math line breaks beside private-use literals', () => {
    const latex = '\uE000\n\n\n\n\uE001\uE000\uE000\n\uE001';
    expect(htmlToLatex(multiline(latex))).toBe(`\\[\n${latex}\n\\]`);
  });
});

// Alignment environments reset \leftskip (\raggedright, \centering, \raggedleft, \justifying), so an indent
// written outside one is lost in the PDF; inside one, \advance keeps the environment's glue and adds the indent.
describe('indent combined with alignment', () => {
  const ENVS = [['left', 'flushleft'], ['center', 'center'], ['right', 'flushright'], ['justify', 'justify']];
  const group = (env, body) => `\\begin{${env}}\n{\\advance\\leftskip by 18pt\\relax\n${body}\n\\par}\n\\end{${env}}`;

  it.each(ENVS)('writes the %s indent inside the %s environment', (align, env) => {
    const out = htmlToLatex(`<p style="margin-left: 24px; text-align: ${align}">Format sample</p>`);
    expect(out).toBe(group(env, 'Format sample'));
  });

  it.each(ENVS)('rebuilds the %s indent with both styles and stays stable', (align, env) => {
    const src = group(env, 'Format sample');
    const p = toDom(doc(src)).querySelector('p');
    expect(p.style.marginLeft).toBe('24px');
    expect(p.style.textAlign).toBe(align);
    expect(p.textContent).toBe('Format sample');
    expect(roundtrip(src)).toBe(src);
  });

  it('writes an aligned indented heading inside the environment', () => {
    const out = htmlToLatex('<h2 style="margin-left: 24px; text-align: center">Head</h2>');
    expect(out).toBe('\\begin{center}\n{\\advance\\leftskip by 18pt\\relax\n\\subsection{Head}\n\\par}\n\\end{center}');
  });

  it('keeps inline wrappers inside the indent group', () => {
    const out = htmlToLatex('<p style="margin-left: 24px; text-align: center; color: #ff0000">Red</p>');
    expect(out).toBe(group('center', '\\textcolor[HTML]{FF0000}{Red}'));
  });

  it('keeps an unaligned indent in the leftskip form', () => {
    expect(htmlToLatex('<p style="margin-left: 24px">Plain</p>')).toBe('{\\leftskip=18pt\\relax\nPlain\n\\par}');
  });

  it('rewrites the legacy leftskip-outside-alignment form to the canonical one', () => {
    const legacy = '{\\leftskip=18pt\\relax\n\\begin{flushleft}\nFormat sample\n\\end{flushleft}\n\\par}';
    const p = toDom(doc(legacy)).querySelector('p');
    expect(p.style.marginLeft).toBe('24px');
    expect(p.style.textAlign).toBe('left');
    expect(roundtrip(legacy)).toBe(group('flushleft', 'Format sample'));
  });

  it('accepts a standalone advance group as an indent', () => {
    const p = toDom(doc('{\\advance\\leftskip by 18pt\\relax\nSolo\n\\par}')).querySelector('p');
    expect(p.style.marginLeft).toBe('24px');
  });

  const advance = '{\\advance\\leftskip by 18pt\\relax x\\par}';
  it.each([
    ['verb', `Use \\verb|${advance}| here`, (root) => expect(root.textContent).toContain('\\advance\\leftskip')],
    ['a comment', `Keep % ${advance}\nthis`, (root) => {
      expect(root.querySelector('.texure-comment textarea').value).toBe(`% ${advance}`);
    }],
    ['inline math', `Math $${advance}$ end`, (root) => {
      expect(root.querySelector('.math-inline').getAttribute('data-latex')).toBe(encodeURIComponent(advance));
    }],
    ['display math', `\\[ ${advance} \\]`, (root) => {
      expect(decodeURIComponent(root.querySelector('.math-block').getAttribute('data-latex'))).toBe(` ${advance} `);
    }],
    ['a listing', `\\begin{lstlisting}\n${advance}\n\\end{lstlisting}`, (root) => {
      expect(decodeURIComponent(root.querySelector('.texure-codeblock').getAttribute('data-texure-code'))).toBe(advance);
    }],
  ])('leaves an advance group inside %s as literal content', (_, src, check) => {
    const html = latexToHtml(doc(src));
    const root = parse(html);
    expect(html).not.toMatch(/__PROTECTED_BLOCK_/);
    expect(root.querySelector('[style*="margin-left"]')).toBeNull();
    check(root);
  });

  it('does not treat escaped braces around advance text as a group', () => {
    const root = toDom(doc('Text \\{\\textbackslash{}advance\\textbackslash{}leftskip by 18pt\\} end'));
    expect(root.querySelector('[style*="margin-left"]')).toBeNull();
    expect(root.textContent).toContain('advance');
  });
});

describe('indent groups after an escaped brace', () => {
  const group = (head) => `${head}{\\advance\\leftskip by 18pt\\relax\nInside\n\\par} after`;
  const legacy = (head) => `${head}{\\leftskip=18pt\\relax\nInside\n\\par} after`;
  const indented = (src) => toDom(doc(src)).querySelector('[style*="margin-left"]');
  it.each([
    ['one backslash (escaped open, real close)', 'A \\', false],
    ['two backslashes (line break, real group)', 'A \\\\', true],
    ['three backslashes (line break, escaped open)', 'A \\\\\\', false],
    ['four backslashes (two line breaks, real group)', 'A \\\\\\\\', true],
    ['no backslash', 'A ', true],
  ])('%s', (_, head, isGroup) => {
    for (const src of [group(head), legacy(head)]) {
      const html = latexToHtml(doc(src));
      expect(html).not.toMatch(/__PROTECTED_BLOCK_/);
      if (isGroup) {
        expect(indented(src)?.textContent).toBe('Inside');
      } else {
        expect(indented(src)).toBeNull();
        expect(parse(html).textContent).toMatch(/\{\\(?:advance\\leftskip by |leftskip=)18pt\\relax/);
      }
    }
  });
});

describe('indent lengths after sanitizing', () => {
  const visual = (src) => parse(sanitizeEditorHtml(latexToHtml(doc(src))));
  const save = (src) => htmlToLatex(sanitizeEditorHtml(latexToHtml(doc(src))));
  const group = (op, len) => `{\\${op}${len}\\relax\nX\n\\par}`;

  it.each([
    ['2cm', '75.874px', '56.906pt'],
    ['10mm', '37.937px', '28.453pt'],
    ['1in', '1in', '1in'],
    ['1ex', '1ex', '1ex'],
    ['2em', '2em', '2em'],
    ['-18pt', '-24px', '-18pt'],
    ['.5em', '0.5em', '0.5em'],
  ])('keeps %s through the sanitizer and back to source', (len, css, saved) => {
    for (const op of ['leftskip=', 'advance\\leftskip by ']) {
      expect(visual(group(op, len)).querySelector('p').style.marginLeft).toBe(css);
      expect(save(group(op, len))).toBe(group('leftskip=', saved));
      expect(save(save(group(op, len)))).toBe(group('leftskip=', saved));
    }
  });

  it('keeps ex inside an alignment environment', () => {
    const src = '\\begin{center}\n{\\advance\\leftskip by 1ex\\relax\nX\n\\par}\n\\end{center}';
    expect(save(src)).toBe(src);
  });

  it('drops a zero indent, which has no effect', () => {
    expect(save(group('leftskip=', '0pt'))).toBe('X');
  });

  it.each([
    ['\\parindent'],
    ['1.5em plus 1fil'],
    ['1e2pt'],
    ['99999pt'],
    ['2bp'],
    ['\\dimexpr 1em+2pt\\relax'],
  ])('keeps the unsupported length %s as exact source in a visible block', (len) => {
    for (const op of ['leftskip=', 'advance\\leftskip by ']) {
      const src = `Before\n\n${group(op, len)}\n\nAfter`;
      const root = visual(src);
      const chip = root.querySelector('[data-texure-latex]');
      expect(chip?.getAttribute('data-texure-latex')).toBe(group(op, len));
      expect(chip.textContent).toContain(len);
      const out = save(src);
      expect(out).toBe(`Before\n\n${group(op, len)}\n\nAfter`);
      expect(save(out)).toBe(out);
    }
  });
});

describe('indents nested in an indent or an alignment', () => {
  const adv = (body) => `{\\advance\\leftskip by 18pt\\relax\n${body}\n\\par}`;
  const stable = (src) => {
    const once = roundtrip(src);
    expect(roundtrip(once)).toBe(once);
    return once;
  };

  it('keeps a nested advance relative inside flushleft', () => {
    const out = stable(`\\begin{flushleft}\n${adv(`Outer\n${adv('Inner')}`)}\n\\end{flushleft}`);
    expect(out).not.toMatch(/\\leftskip=/);
    expect(out.match(/\\advance\\leftskip by 18pt/g)).toHaveLength(2);
    const inner = toDom(doc(out)).querySelectorAll('[style*="margin-left"]');
    expect(Array.from(inner).map((el) => el.style.marginLeft)).toEqual(['24px', '24px']);
  });

  it('keeps a multi-paragraph indent in center relative to the centering glue', () => {
    const out = stable(`\\begin{center}\n${adv('P1\n\nP2')}\n\\end{center}`);
    expect(out).toMatch(/^\\begin\{center\}\n\{\\advance\\leftskip by 18pt\\relax\n+P1\n\nP2\n+\\par\}\n\\end\{center\}$/);
  });

  it('keeps an indent with display math in flushright relative', () => {
    const out = stable(`\\begin{flushright}\n${adv('P1 \\[ x \\] P2')}\n\\end{flushright}`);
    expect(out).not.toMatch(/\\leftskip=/);
    expect(out).toContain('\\[\n x \n\\]');
  });

  it('writes an indented paragraph inside an aligned indented div relative', () => {
    const out = htmlToLatex('<div style="text-align: justify; margin-left: 24px"><p style="margin-left: 24px">X</p></div>');
    expect(out).not.toMatch(/\\leftskip=/);
    expect(out.match(/\\advance\\leftskip by 18pt/g)).toHaveLength(2);
    const once = roundtrip(out);
    expect(roundtrip(once)).toBe(once);
    expect(once).not.toMatch(/\\leftskip=/);
    expect(once.match(/\\advance\\leftskip by 18pt/g)).toHaveLength(2);
  });

  it('keeps two-level relative indents without alignment from source-generated markup', () => {
    const out = stable(adv(`Outer\n${adv('Inner')}`));
    expect(out).toMatch(/^\{\\leftskip=18pt\\relax\n+Outer\n+\{\\advance\\leftskip by 18pt\\relax\nInner\n\\par\}\n+\\par\}$/);
  });

  it('keeps a negative nested indent relative and drops a zero one', () => {
    const neg = stable(`{\\leftskip=36pt\\relax\nA\n{\\advance\\leftskip by -18pt\\relax\nB\n\\par}\n\\par}`);
    expect(neg).toContain('{\\advance\\leftskip by -18pt\\relax\nB\n\\par}');
    const zero = stable(`{\\leftskip=18pt\\relax\nA\n{\\advance\\leftskip by 0pt\\relax\nB\n\\par}\n\\par}`);
    expect(zero.match(/leftskip/g)).toHaveLength(1);
    expect(zero).toContain('B');
  });

  it('shows a nested absolute leftskip as its distance from the parent and saves it relative', () => {
    const src = '{\\leftskip=18pt\\relax\nA\n{\\leftskip=36pt\\relax\nB\n\\par}\n\\par}';
    const root = toDom(doc(src));
    expect(root.querySelector('[data-texure-latex]')).toBeNull();
    const outer = root.firstElementChild;
    expect(outer.style.marginLeft).toBe('24px');
    const inner = outer.querySelector('[style*="margin-left"]');
    expect(inner.style.marginLeft).toBe('24px');
    expect(inner.getAttribute('contenteditable')).toBeNull();
    const out = stable(src);
    expect(out).toMatch(/^\{\\leftskip=18pt\\relax\n+A\n+\{\\advance\\leftskip by 18pt\\relax\nB\n\\par\}\n+\\par\}$/);
  });

  const toAbsolute = (len) => {
    const [, n, u] = len.match(/^([\d.]+)(pt|cm)$/);
    return Number(n) * (u === 'pt' ? 4 / 3 : (72.27 / 2.54) * (4 / 3));
  };
  it.each([
    ['an equal inner length', '18pt', null],
    ['a smaller inner length', '10pt', '-10.667px'],
    ['mixed absolute units', '1cm', '13.937px'],
  ])('keeps a nested absolute leftskip with %s at its TeX position', (_, len, margin) => {
    const src = `\\begin{flushleft}\n${adv(`A\n{\\leftskip=${len}\\relax\nB\n\\par}`)}\n\\end{flushleft}`;
    const root = toDom(doc(src));
    const b = Array.from(root.querySelectorAll('p')).find((p) => p.textContent === 'B');
    expect(b.style.marginLeft || null).toBe(margin === null ? '0px' : margin);
    expect(b.closest('[contenteditable="false"]')).toBeNull();
    expect(root.querySelector('[data-texure-latex]')).toBeNull();
    const target = toAbsolute(len);
    expect(cumulativeMarginPx(b)).toBeCloseTo(target, 2);
    const out = stable(src);
    expect(out).toContain('B');
  });

  it.each([
    ['a font-relative parent', '{\\leftskip=2em\\relax\nA\n{\\leftskip=18pt\\relax\nB\n\\par}\n\\par}', '{\\leftskip=18pt\\relax\nB\n\\par}'],
    ['a font-relative child', '{\\leftskip=18pt\\relax\nA\n{\\leftskip=3em\\relax\nB\n\\par}\n\\par}', '{\\leftskip=3em\\relax\nB\n\\par}'],
    ['an em parent with an ex child', '{\\leftskip=2em\\relax\nA\n{\\leftskip=3ex\\relax\nB\n\\par}\n\\par}', '{\\leftskip=3ex\\relax\nB\n\\par}'],
    ['a dimexpr child', '{\\leftskip=18pt\\relax\nA\n{\\leftskip=\\dimexpr 1em+2pt\\relax\\relax\nB\n\\par}\n\\par}', '{\\leftskip=\\dimexpr 1em+2pt\\relax\\relax\nB\n\\par}'],
  ])('keeps a nested absolute leftskip under %s as exact source', (_, src, inner) => {
    const chip = toDom(doc(src)).querySelector('[data-texure-latex]');
    expect(chip.getAttribute('data-texure-latex')).toBe(inner);
    expect(stable(src)).toContain(inner);
  });

  it('shows a nested absolute em leftskip under an em parent as an editable em distance', () => {
    const src = '{\\leftskip=2em\\relax\nA\n{\\leftskip=3em\\relax\nB\n\\par}\n\\par}';
    const root = toDom(doc(src));
    expect(root.querySelector('[data-texure-latex]')).toBeNull();
    const b = Array.from(root.querySelectorAll('p')).find((p) => p.textContent === 'B');
    expect(b.style.marginLeft).toBe('1em');
    expect(stable(src)).toMatch(/\{\\advance\\leftskip by 1em\\relax\nB\n\\par\}/);
  });

  it('keeps a top-level dimexpr group with its own relax as exact source', () => {
    const src = '{\\leftskip=\\dimexpr 1em+2pt\\relax\\relax\nX\n\\par}';
    expect(toDom(doc(src)).querySelector('[data-texure-latex]').getAttribute('data-texure-latex')).toBe(src);
    expect(stable(src)).toBe(src);
  });

  it('leaves adjacent top-level indents, lists and quotes in the absolute form', () => {
    const src = '{\\leftskip=18pt\\relax\nOne\n\\par}\n\n{\\leftskip=36pt\\relax\nTwo\n\\par}\n\n\\begin{itemize}\n  \\item {\\leftskip=18pt\\relax\nItem\n\\par}\n\\end{itemize}\n\n{\\leftskip=18pt\\relax\n\\begin{quote}\nQ\n\\end{quote}\n\\par}';
    const out = stable(src);
    expect(out).not.toMatch(/\\advance/);
    expect(out.match(/\\leftskip=/g)).toHaveLength(4);
  });
});

describe('raw indent block for unsupported lengths', () => {
  const save = (src) => htmlToLatex(sanitizeEditorHtml(latexToHtml(doc(src))));
  it('escapes quotes, ampersands and markup, and keeps the exact source', () => {
    const group = '{\\leftskip=\\parindent\\relax\nA "q" \' & <img src=x onerror=alert(1)> <script>x</script> B\n\\par}';
    const html = sanitizeEditorHtml(latexToHtml(doc(group)));
    const root = parse(html);
    expect(root.querySelector('img, script, [onerror]')).toBeNull();
    const chip = root.querySelector('[data-texure-latex]');
    expect(chip.getAttribute('data-texure-latex')).toBe(group);
    expect(chip.textContent).toBe(group);
    expect(chip.getAttribute('contenteditable')).toBe('false');
    let out = group;
    for (let i = 0; i < 3; i += 1) out = save(out);
    expect(out).toBe(group);
  });

  it('leaves an unbalanced unsupported group as text', () => {
    const html = sanitizeEditorHtml(latexToHtml(doc('{\\leftskip=\\parindent\\relax\nX')));
    expect(parse(html).querySelector('[data-texure-latex]')).toBeNull();
    expect(parse(html).textContent).toContain('X');
  });

  it('keeps the block in place between surrounding text, math and formatting', () => {
    const group = '{\\advance\\leftskip by \\parindent\\relax\nMid $m$\n\\par}';
    const out = save(`Lead \\textbf{bold} $a$\n\n${group}\n\nTail \\textit{it}`);
    expect(out).toBe(`Lead \\textbf{bold} $a$\n\n${group}\n\nTail \\textit{it}`);
  });

  it('keeps an unsupported group inside an alignment environment', () => {
    const src = '\\begin{center}\n{\\advance\\leftskip by \\parindent\\relax\nC\n\\par}\n\\end{center}';
    expect(save(src)).toBe(src);
  });
});

describe('raw indent block line breaks', () => {
  const save = (src) => htmlToLatex(sanitizeEditorHtml(latexToHtml(doc(src))));
  it.each([
    ['blank lines', '{\\leftskip=\\parindent\\relax\nA\n\n\n\nB\n\\par}', ''],
    ['blank lines beside display math', '{\\leftskip=\\parindent\\relax\nA\n\n\n\nB\n\\par}', '\n\n\\[\nm\n\n\nn\n\\]'],
    ['private-use characters', '{\\leftskip=\\parindent\\relax\n\uE000\uE001\uE000\n\n\n\uE001\n\\par}', '\n\nP \uE000\uE000\uE001 q'],
    ['private-use characters beside display math', '{\\leftskip=\\parindent\\relax\n\uE001\uE000\uE001\n\n\n\nx\n\\par}', '\n\n\\[\n\uE000\n\n\n\uE001\n\\]'],
  ])('keeps %s inside the group exactly', (_, group, rest) => {
    const src = `${group}${rest}`;
    const chip = parse(sanitizeEditorHtml(latexToHtml(doc(src)))).querySelector('[data-texure-latex]');
    expect(chip.getAttribute('data-texure-latex')).toBe(group);
    let out = src;
    for (let i = 0; i < 3; i += 1) out = save(out);
    expect(out).toBe(src);
  });
});

describe('absolute indents inside alignment environments', () => {
  const save = (src) => htmlToLatex(sanitizeEditorHtml(latexToHtml(doc(src))));
  const abs = (body) => `{\\leftskip=18pt\\relax\n${body}\n\\par}`;
  const adv = (body) => `{\\advance\\leftskip by 18pt\\relax\n${body}\n\\par}`;
  it.each(['center', 'flushright'])('keeps an absolute indent in %s as exact source, since it replaces the alignment glue', (env) => {
    const src = `\\begin{${env}}\n${abs('X')}\n\\end{${env}}`;
    const chip = toDom(doc(src)).querySelector('[data-texure-latex]');
    expect(chip.getAttribute('data-texure-latex')).toBe(abs('X'));
    expect(save(src)).toBe(src);
    expect(save(save(src))).toBe(src);
  });

  it.each(['flushleft', 'justify'])('keeps an absolute indent in %s editable, where it equals the relative form', (env) => {
    const src = `\\begin{${env}}\n${abs('X')}\n\\end{${env}}`;
    const root = toDom(doc(src));
    expect(root.querySelector('[data-texure-latex]')).toBeNull();
    expect(root.querySelector('p').style.marginLeft).toBe('24px');
  });

  it('keeps an absolute indent nested in an advance group inside center as exact source', () => {
    const src = `\\begin{center}\n${adv(`A\n\n${abs('B')}`)}\n\\end{center}`;
    const root = toDom(doc(src));
    expect(root.querySelector('[data-texure-latex]').getAttribute('data-texure-latex')).toBe(abs('B'));
    const out = save(src);
    expect(out).toContain(abs('B'));
    expect(save(out)).toBe(out);
  });

  it('ignores alignment environments that are closed before the group or sit in code', () => {
    const src = `\\begin{center}\nC\n\\end{center}\n\n\\verb|\\begin{center}|\n\n${abs('X')}`;
    const root = toDom(doc(src));
    expect(root.querySelector('[data-texure-latex]')).toBeNull();
    expect(Array.from(root.querySelectorAll('p')).find((p) => p.textContent === 'X').style.marginLeft).toBe('24px');
  });
});
