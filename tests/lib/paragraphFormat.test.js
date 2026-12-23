import { describe, expect, it } from 'vitest';
import fc from 'fast-check';
import { htmlToLatex, latexToHtml } from '../../src/lib/latex';
import { readParagraphFormat, writeParagraphFormat } from '../../src/lib/paragraphFormat';
import { sanitizeEditorHtml } from '../../src/lib/sanitize';

const tex = String.raw;
const render = (source) => {
  const root = document.createElement('div');
  root.innerHTML = sanitizeEditorHtml(latexToHtml(source));
  return root;
};
const resave = (source) => htmlToLatex(render(source));
const styled = (css, tag = 'p') => {
  const element = document.createElement(tag);
  if (css) element.setAttribute('style', css);
  return element;
};
const NONE = { left: null, right: null, firstLine: null, before: null, after: null };
const BLOCK = 'p, li, h1, h2, h3, h4, blockquote, div';
const blockOf = (root, word) => {
  const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
  while (walker.nextNode()) if (walker.currentNode.data.includes(word)) return walker.currentNode.parentElement.closest(BLOCK);
  return null;
};

describe('reading and writing the format of an element', () => {
  it.each([
    ['', NONE],
    ['margin: 12pt 1in 6pt 0.5in; text-indent: -0.25in',
      { left: 0.5, right: 1, firstLine: -0.25, before: 12, after: 6 }],
    ['margin-left: 24px', { ...NONE, left: 0.25 }],
    ['margin-left: 0px; margin-right: 0', NONE],
    ['text-indent: 0; margin-top: 0pt; margin-bottom: 0px', { ...NONE, firstLine: 0, before: 0, after: 0 }],
    ['margin-left: 2.54cm; margin-top: 16px', { ...NONE, left: 1, before: 12 }],
    ['margin-left: 5%; text-indent: auto', NONE],
  ])('reads "%s"', (css, format) => {
    expect(readParagraphFormat(styled(css))).toEqual(format);
  });

  it('reads font-relative lengths from the size of the text', () => {
    document.body.append(styled('font-size: 24px; margin-left: 2em; margin-top: 1em'));
    expect(readParagraphFormat(document.body.lastChild)).toEqual({ ...NONE, left: 0.5, before: 18 });
    document.body.lastChild.remove();
  });

  it('changes only the fields in the patch and leaves no empty style', () => {
    const p = styled('color: red; margin-left: 24px');
    writeParagraphFormat(p, { firstLine: 0.5, before: 0 });
    expect(p.style.color).toBe('red');
    expect(readParagraphFormat(p)).toEqual({ left: 0.25, right: null, firstLine: 0.5, before: 0, after: null });
    p.style.removeProperty('color');
    writeParagraphFormat(p, { left: 0, firstLine: null, before: null });
    expect(p.outerHTML).toBe('<p></p>');
  });

  it('limits values that no page can show and ignores what is not a number', () => {
    const p = styled('');
    writeParagraphFormat(p, { left: 1e9, right: -1e9, before: -3, after: 1e9, firstLine: NaN });
    expect(readParagraphFormat(p)).toEqual({ left: 20, right: -20, firstLine: null, before: 0, after: 1440 });
    const saved = htmlToLatex(Object.assign(document.createElement('div'), { innerHTML: `<p style="${p.getAttribute('style')}">Far</p>` }));
    expect(readParagraphFormat(blockOf(render(saved), 'Far'))).toEqual(readParagraphFormat(p));
  });
});

describe('formatting in sanitized markup', () => {
  const clean = (css) => {
    const root = document.createElement('div');
    root.innerHTML = sanitizeEditorHtml(`<p style="${css}">Text</p>`);
    return readParagraphFormat(root.firstChild);
  };

  it('keeps every field, also when the browser joined the margins into one declaration', () => {
    const format = { left: 0.5, right: 1, firstLine: -0.25, before: 12, after: 0 };
    expect(clean('margin-top: 12pt; margin-right: 1in; margin-bottom: 0pt; margin-left: 0.5in; text-indent: -0.25in')).toEqual(format);
    expect(clean('margin: 12pt 1in 0pt 0.5in; text-indent: -0.25in')).toEqual(format);
    expect(clean('margin: 12pt 1in')).toEqual({ ...NONE, left: 1, right: 1, before: 12, after: 12 });
  });

  it('drops values that are not plain lengths', () => {
    expect(clean('margin: calc(1px) auto 1vh url(x); margin-top: expression(1); margin-bottom: 1vh; text-indent: var(--x)')).toEqual(NONE);
  });
});

describe('the TeX of a formatted paragraph', () => {
  it.each([
    ['every setting', '<p style="margin: 12pt 1in 6pt 0.5in; text-indent: -0.25in">Text</p>',
      '{\\leftskip=0.5in\\rightskip=1in\\parskip=12pt\\relax\n\\noindent\\hspace*{-0.25in}Text\n\\par\\vspace{6pt}}'],
    ['a first line', '<p style="text-indent: 0.5in">Text</p>', '{\\relax\n\\noindent\\hspace*{0.5in}Text\n\\par}'],
    ['explicit zeros', '<p style="text-indent: 0in; margin-top: 0pt; margin-bottom: 0pt">Text</p>', '{\\parskip=0pt\\relax\n\\noindent Text\n\\par\\vspace{0pt}}'],
    ['pixels', '<p style="margin-left: 24px; margin-right: 48px">Text</p>', '{\\leftskip=18pt\\rightskip=36pt\\relax\nText\n\\par}'],
    ['a Tab indent alone', '<p style="margin-left: 24px">Text</p>', '{\\leftskip=18pt\\relax\nText\n\\par}'],
    ['an alignment', '<p style="text-align: center; margin-left: 0.5in; margin-right: 1in; margin-top: 12pt">Text</p>',
      '\\begin{center}\n{\\advance\\leftskip by 0.5in\\advance\\rightskip by 1in\\parskip=12pt\\relax\nText\n\\par}\n\\end{center}'],
    ['a list item', '<ul><li style="text-indent: 0.5in; margin-bottom: 6pt">Text</li></ul>',
      '\\begin{itemize}\n  \\item {\\relax\n\\noindent\\hspace*{0.5in}Text\n\\par\\vspace{6pt}}\n\\end{itemize}'],
    ['a nested right indent', '<div style="margin-right: 1in"><p style="margin-right: 0.5in">Text</p><p>Next</p></div>',
      '{\\rightskip=1in\\relax\n{\\advance\\rightskip by 0.5in\\relax\nText\n\\par}\n\nNext\n\\par}'],
    ['a heading', '<h2 style="margin-top: 12pt; margin-bottom: 6pt">Text</h2>',
      tex`{\parskip=\dimexpr 12pt-3.25ex\relax\relax` + '\n\\subsection{Text}\n'
      + tex`\par\global\everypar\everypar\global\csname @afterindentfalse\endcsname\vspace{\dimexpr 6pt-\lastskip\relax}}`],
    ['a run-in heading', '<h4 style="margin-right: 1in">Text</h4>',
      '{\\rightskip=1in\\relax\n\\paragraph{Text}\\leavevmode\n' + tex`\par\global\everypar\everypar\global\csname @afterindentfalse\endcsname}`],
    ['a centered heading', '<h1 style="text-align: center; margin-right: 1in">Text</h1>',
      '\\begin{center}\n{\\advance\\rightskip by 1in\\relax\n\\section{Text}\n\\par}\n\\end{center}'],
  ])('writes %s', (_, html, source) => {
    expect(htmlToLatex(html)).toBe(source);
    expect(resave(source)).toBe(source);
    const root = document.createElement('div');
    root.innerHTML = html;
    expect(readParagraphFormat(blockOf(render(source), 'Text'))).toEqual(readParagraphFormat(blockOf(root, 'Text')));
  });

  it('starts a new TeX paragraph after loose text, so the settings do not reach it', () => {
    expect(htmlToLatex('Loose<p style="margin-top: 12pt">Text</p>tail')).toBe('Loose\n\n{\\parskip=12pt\\relax\nText\n\\par}\n\ntail');
    expect(htmlToLatex('Loose<p style="margin-top: 12pt"><br></p>tail')).toBe('Loose\n\ntail');
  });

  it('puts the group of a quote inside the environment, which resets both margins', () => {
    const source = htmlToLatex('<blockquote style="margin-left: 0.5in; margin-top: 12pt">Text</blockquote>');
    expect(source).toMatch(/^\\begin\{quote\}\s+\{\\leftskip=0\.5in\\parskip=12pt\\relax\nText\n\\par\}\s+\\end\{quote\}$/);
    expect(resave(source)).toBe(source);
    expect(readParagraphFormat(blockOf(render(source), 'Text'))).toEqual({ ...NONE, left: 0.5, before: 12 });
  });

  it('applies the first line and space before only to the text above a nested list', () => {
    const source = htmlToLatex('<ul><li style="text-indent: 0.5in; margin-top: 12pt; margin-bottom: 6pt">Text<ul><li>Inner</li></ul></li></ul>');
    expect(resave(source)).toBe(source);
    const root = render(source);
    expect(readParagraphFormat(blockOf(root, 'Text'))).toEqual({ ...NONE, firstLine: 0.5, before: 12 });
    expect(readParagraphFormat(blockOf(root, 'Inner'))).toEqual(NONE);
    expect(readParagraphFormat(root.querySelector('li'))).toEqual({ ...NONE, after: 6 });
  });

  it('drops the formatting where a color command around the list could not hold a paragraph', () => {
    const html = (css) => `<ul style="color: #ff0000"><li style="${css}">Text</li></ul>`;
    expect(htmlToLatex(html('margin-top: 12pt; text-indent: 1in'))).toBe(htmlToLatex(html('')));
  });

  it('drops lengths that TeX cannot show and keeps the text', () => {
    expect(htmlToLatex('<p style="margin-right: 5%; text-indent: -9999px; margin-top: -4px">Text</p>')).toBe('Text');
  });

  it('keeps widgets, notes, images, comments and line breaks in the paragraph', () => {
    const body = tex`A $x^2$\footnote{Note \par} \includegraphics[width=0.5\linewidth]{a.png} \cite{key} \verb|\par}| \textbf{B}\\C % \par}` + '\nD \\foo{\n\n\\par}';
    for (const [open, close] of [['', ''], ['\\begin{flushright}\n', '\n\\end{flushright}']]) {
      const by = close ? ['\\advance\\leftskip by ', '\\advance\\rightskip by '] : ['\\leftskip=', '\\rightskip='];
      const source = `${open}{${by[0]}0.5in${by[1]}1in\\relax\n\\noindent\\hspace*{0.25in}${body}\n\\par\\vspace{6pt}}${close}`;
      const paragraph = blockOf(render(source), 'A');
      expect(paragraph.tagName).toBe('P');
      expect(readParagraphFormat(paragraph)).toEqual({ left: 0.5, right: 1, firstLine: 0.25, before: null, after: 6 });
      expect(resave(source)).toBe(source);
    }
  });
});

describe('source written by hand', () => {
  it.each([
    ['a different unit', '{\\rightskip=1cm\\relax\nText\n\\par}'],
    ['no paragraph end', '{\\rightskip=1in\\relax\nText}'],
    ['a paragraph end in a comment', '{\\rightskip=1in\\relax\nText % \\par\n}'],
    ['a different command', '{\\parindent=0pt\\parskip=3pt\\relax\nText\n\\par}'],
    ['a group that crosses columns', '{\\rightskip=1in\\relax\n\\begin{multicols}{2}Text\\par}\\end{multicols}'],
    ['no group', '\\noindent Text\n\n\\vspace{6pt}'],
  ])('does not read %s as paragraph formatting', (_, source) => {
    const root = render(source);
    expect(readParagraphFormat(blockOf(root, 'Text'))).toEqual(NONE);
    expect(root.querySelector('.texure-custom-latex, [data-texure-latex], .texure-columns')).toBeTruthy();
  });

  it.each([
    ['space before two paragraphs', '{\\parskip=12pt\\relax\nText\n\nMore\n\\par}'],
    ['a heading with the settings of a paragraph', '{\\parskip=12pt\\relax\n\\section{Text}\n\\par}'],
    ['a paragraph with the settings of a heading', tex`{\parskip=\dimexpr 12pt-3.5ex\relax\relax` + '\nText\n\\par}'],
    ['an absolute indent that cancels centering', '\\begin{center}\n{\\rightskip=1in\\relax\nText\n\\par}\n\\end{center}'],
    ['an indent wider than any page', '{\\rightskip=99in\\relax\nText $x$ % note\n\\par}'],
  ])('keeps %s as exact source', (_, source) => {
    const chip = render(source).querySelector('[contenteditable="false"][data-texure-latex]');
    expect(chip.dataset.texureLatex).toContain('Text');
    expect(resave(source)).toBe(source);
  });

  it('shows two paragraphs that share their indents in one editable block', () => {
    const source = '{\\leftskip=0.5in\\rightskip=1in\\relax\nText\n\nMore\n\\par}';
    const root = render(source);
    expect(root.querySelector('[contenteditable="false"]')).toBeNull();
    expect(readParagraphFormat(root.firstChild)).toEqual({ ...NONE, left: 0.5, right: 1 });
    expect(resave(source)).toBe(source);
  });

  it('never loses, repeats or leaks anything around broken LaTeX in a group', () => {
    const pieces = ['{', '}', '\\{', 'one ', '\n\n', '\n', '\\par', '\\par}', '\\vspace{6pt}', '\\noindent ', '\\begin{foo}', '\\end{foo}', '\\begin{center}', '\\end{center}',
      '{\\leftskip=1em\\relax ', '{\\parskip=3pt\\relax ', '{\\rightskip=2in\\relax ', '\\section{two}', '\\foo{three}', '% four\n', '\\footnote{five}', '\\item ', '\\begin{multicols}{2}', '\\end{multicols}', ' $x$ '];
    fc.assert(fc.property(fc.array(fc.constantFrom(...pieces), { maxLength: 10 }), (parts) => {
      const source = `Start\n\n{\\rightskip=1in\\relax\n${parts.join('')}\n\\par}\n\nEnd`;
      const saved = resave(source);
      expect(saved).not.toContain('__PROTECTED');
      for (const word of ['Start', 'one', 'two', '\\foo{three}', '% four', '\\footnote{five}', 'End']) {
        expect(saved.split(word).length, word).toBe(source.split(word).length);
      }
    }), { numRuns: 400, seed: 20261222 });
  }, 20000);
});

it('keeps every format, alignment and word across round trips for any mix of neighbours', () => {
  const inches = fc.oneof(fc.constantFrom(0.5, -0.25, 1), fc.integer({ min: -1000, max: 3000 }).map((n) => n / 1000));
  const points = fc.oneof(fc.constantFrom(0, 6, 12), fc.integer({ min: 0, max: 7200 }).map((n) => n / 100));
  const format = fc.record({
    left: fc.option(inches), right: fc.option(inches), firstLine: fc.option(fc.oneof(fc.constant(0), inches)), before: fc.option(points), after: fc.option(points),
  });
  const content = fc.array(fc.constantFrom('word', '<b>bold</b>', '<br>', 'x &amp; {y} 5%', '<span class="math-inline" data-latex="a%5E2">a</span>',
    '<input type="button" class="texure-footnote" data-texure-latex="\\footnote{n}">', '<img src="a.png">',
    '<span class="texure-custom-latex" contenteditable="false"><textarea>\\cite{k}</textarea></span>',
    '<span class="texure-custom-latex" contenteditable="false"><textarea>% note</textarea></span>'), { maxLength: 4 });
  const block = fc.record({
    tag: fc.constantFrom('p', 'p', 'div', 'h1', 'h2', 'h3', 'h4', 'ul', 'ol', 'blockquote'),
    align: fc.constantFrom('', '', 'left', 'center', 'right', 'justify'), format, content, px: fc.boolean(),
  });
  const section = fc.record({ blocks: fc.array(block, { minLength: 1, maxLength: 4 }), columns: fc.boolean() });

  fc.assert(fc.property(fc.array(section, { minLength: 1, maxLength: 3 }), (sections) => {
    const page = document.createElement('div');
    const expected = [];
    for (const { blocks, columns } of sections) {
      let parent = page;
      if (columns) {
        page.insertAdjacentHTML('beforeend', '<div class="texure-columns" style="column-count: 2"></div>');
        parent = page.lastChild;
      }
      for (const item of blocks) {
        const word = `W${expected.length}W`;
        const list = item.tag === 'ul' || item.tag === 'ol';
        const element = document.createElement(list ? 'li' : item.tag);
        element.innerHTML = `${word} ${item.content.join(' ')} end`;
        if (item.align) element.style.textAlign = item.align;
        writeParagraphFormat(element, item.format);
        if (item.px && item.format.left) element.style.marginLeft = `${item.format.left * 96}px`;
        const wrapper = list ? document.createElement(item.tag) : null;
        wrapper?.append(element);
        parent.append(wrapper ?? element);
        expected.push({ word, item, format: { ...item.format, left: item.format.left || null, right: item.format.right || null, ...(/^h/.test(item.tag) && { firstLine: null }) } });
      }
    }
    const saved = htmlToLatex(page);
    const root = render(saved);
    expect(htmlToLatex(root)).toBe(saved);
    expect(root.textContent).not.toMatch(/__PROTECTED|\\(?:left|right|par)skip|\\par|\\relax/);
    expect(root.textContent.match(/W\d+W/g)).toEqual(expected.map(({ word }) => word));
    for (const { word, item, format: wanted } of expected) {
      const element = blockOf(root, word);
      const outer = item.tag === 'blockquote' ? element.closest('blockquote') : element;
      expect(outer.tagName.toLowerCase()).toBe({ ul: 'li', ol: 'li', div: 'p' }[item.tag] ?? item.tag);
      expect(element.style.textAlign).toBe(item.align);
      const actual = readParagraphFormat(element);
      for (const [field, value] of Object.entries(wanted)) {
        if (value === null) expect(actual[field], `${word} ${field}`).toBeNull();
        else expect(Math.abs(actual[field] - value), `${word} ${field}`).toBeLessThan(field === 'before' || field === 'after' ? 0.05 : 0.005);
      }
    }
  }), { numRuns: 300, seed: 20261222 });
}, 20000);

it.each(['\\newpage', '\\clearpage'])('shows %s as a page break and writes it back', command => {
  const source = `Before\n\n${command}\n\nAfter`;
  const html = sanitizeEditorHtml(latexToHtml(source));
  expect(html).toContain(`data-texure-latex="${command}"`);
  expect(html).not.toContain('textarea');
  expect(htmlToLatex(html).replace(/\n+/g, '\n\n')).toBe(source);
});
