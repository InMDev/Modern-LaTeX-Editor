import { describe, expect, it } from 'vitest';
import fc from 'fast-check';
import { accessibleHtml } from '../../src/lib/accessibleHtml';
import { htmlToLatex, latexToHtml } from '../../src/lib/latex';
import { sanitizeEditorHtml } from '../../src/lib/sanitize';

function render(source) {
  const root = document.createElement('div');
  root.innerHTML = sanitizeEditorHtml(latexToHtml(source));
  return root;
}
const roundtrip = source => htmlToLatex(render(source));
// The paragraphs TeX reads: it skips leading blanks, a comment hides its line ending, and an empty line ends a paragraph.
function paragraphs(source) {
  const result = [''];
  for (const line of source.split(/\r\n?|\n/)) {
    const [, text, comment] = /^[ \t]*((?:\\.|[^%\\])*)(%?)/.exec(line);
    if (!text && !comment) result.push('');
    else result[result.length - 1] += text + (comment ? '' : ' ');
  }
  return result.map(text => text.replace(/\s+/g, ' ').trim()).filter(Boolean);
}

describe('comments', () => {
  it.each([
    ['a leading line', '% note\nText'],
    ['CRLF line endings', '% note\r\nText % tail\r\nmore'],
    ['a space-suppressing tail', 'Text%\nmore'],
    ['a commented block', 'Text % one\n  % two {\n% three \\item\nmore'],
    ['the end of a paragraph', 'One % note\n\nTwo'],
    ['its own paragraph', 'One\n\n% note\n\nTwo'],
    ['the end of the file', 'One % note'],
    ['a styled phrase', '\\textbf{bold % note\nphrase}'],
    ['an escaped percent', '50\\% done % note\nnext'],
  ])('survive a visual edit as %s', (_, source) => {
    const root = render(source);
    expect(htmlToLatex(root)).toBe(source);
    expect(root.querySelector('.texure-comment')).toBeTruthy();
  });

  it('do not add a bullet to a list or swallow its items', () => {
    const source = '\\begin{itemize}\n% first\n\\setlength\\itemsep{0em}\n\\item a % second\n% third\n\\item b\n\\end{itemize}';
    const root = render(source);
    expect(Array.from(root.querySelectorAll('li'), item => item.textContent.trim()[0])).toEqual(['a', 'b']);
    const out = htmlToLatex(root);
    expect(out.match(/\\item\b/g)).toHaveLength(2);
    for (const kept of ['% first\n', '\\setlength\\itemsep{0em}', '% second\n% third\n']) expect(out).toContain(kept);
    expect(roundtrip(out)).toBe(out);
  });

  it('end their line when an edit joins the following text to them', () => {
    const root = render('One % note\n\nTwo');
    const [first, second] = root.querySelectorAll('p');
    first.append(...second.childNodes);
    second.remove();
    expect(htmlToLatex(root)).toBe('One % note\nTwo');
    const field = root.querySelector('textarea');
    field.value = '% changed';
    expect(htmlToLatex(root)).toBe('One % changed\nTwo');
  });

  it('stay out of the accessible HTML export', async () => {
    const html = await accessibleHtml('\\begin{document}\nShown % private note\ntext\n\\end{document}', 'Doc');
    expect(html).toContain('Shown');
    expect(html).not.toContain('private note');
  });

  it('never change what TeX typesets, and settle after one pass', () => {
    const piece = fc.constantFrom('word', ' ', '\n', '\n\n', '\r\n', '% c', '%', '% \\item {', '\\%', '\\textbf{b}', ' $x$ ', '\\cite{k}', '  ');
    fc.assert(fc.property(fc.array(piece, { maxLength: 14 }), parts => {
      const source = parts.join('');
      const once = roundtrip(source);
      expect(paragraphs(once)).toEqual(paragraphs(source));
      expect(roundtrip(once)).toBe(once);
    }), { seed: 20261222, numRuns: 600 });
  }, 20000);
});

describe('image options', () => {
  it.each([
    'width=0.5\\textwidth', 'width=8mm', 'height=3cm,keepaspectratio', 'scale=.4', 'width=0.4\\linewidth,trim=1 2 3 4,clip',
    'width=1cm,% note\nheight=2cm',
  ])('keep [%s] as written', options => {
    const source = `Before \\includegraphics[${options}]{fig/a.png} after`;
    expect(roundtrip(source)).toBe(source);
  });

  it('keep the natural size of an image without options', () => {
    expect(roundtrip('\\includegraphics{fig/a.png}')).toBe('\\includegraphics{fig/a.png}');
  });

  it.each(['my fig.png', '_figs/a.png', '図.png', 'figs/a:b.png', 'a b', '\\figures/a.png', 'C#/a & b.png'])('keep the image path %s', path => {
    const source = `Before \\includegraphics[width=2cm]{${path}} after`;
    expect(roundtrip(source)).toBe(source);
  });

  it('accept spaces between the parts of the command', () => {
    expect(roundtrip('\\includegraphics [width=2cm] {a.png}')).toBe('\\includegraphics[width=2cm]{a.png}');
  });

  it('serialize a project image by its path and never load an unsafe one', () => {
    const image = (src, path) => sanitizeEditorHtml(`<p><img src="${src}" data-texure-image-path="${path}" data-texure-img-width="0.5"></p>`);
    expect(htmlToLatex(image('blob:http://localhost/1', 'images/a.png'))).toBe('\\includegraphics[width=0.5\\linewidth]{images/a.png}');
    expect(image('javascript:alert(1)', 'a.png')).not.toContain('javascript');
  });
});

it.each(['chapters/two.pdf', 'file:notes.pdf', 'https://example.org/a'])('keeps the link target %s', url => {
  const source = `See \\href{${url}}{the \\textbf{notes}}.`;
  expect(roundtrip(source)).toBe(source);
  expect(sanitizeEditorHtml(latexToHtml(source)).includes(` href="${url}"`)).toBe(url.startsWith('https:'));
});

describe('groups in braces', () => {
  it.each([
    '{\\Large Big words} after', '{\\bfseries x} y', '{\\color{red} x} and {\\em y}', 'the {GPU} time', '{\\small\\centering text\\par}', "B{\\'e}zier",
    '\\textbf{{\\it a} b}', '{\\Large\nBig\n\nTwo\n}\n\nNext', '\\section{The {GPU} case}', '\\textcolor{red}{a {b}} {c}', '\\small\\centering x', '\\Large{Big} x',
    '\\href{https://example.org}{x {Y}}', '\\includegraphics{a.png} {b}', 'x{}y', '{ % c }\n}', '{\\leftskip=0.5in\\relax\nA {\\bf b} c\n\\par}',
  ])('keep %s as it is', source => expect(roundtrip(source)).toBe(source));

  it('stay in place when the text around them changes', () => {
    const page = document.createElement('div');
    page.innerHTML = sanitizeEditorHtml(latexToHtml('The {\\bf bold} word.'));
    page.querySelector('p').append(' More');
    expect(htmlToLatex(page)).toBe('The {\\bf bold} word. More');
  });

  it('never change what TeX typesets, for any nesting', () => {
    const { tree } = fc.letrec(tie => ({ tree: fc.array(fc.oneof({ weight: 3, arbitrary: fc.constantFrom('word', ' ', '\n\n', '\\bf ', '\\Large ', '\\{', '\\\\ ', '$x_{1}$', '\\cite{k}') },
      tie('tree').map(text => `{${text}}`), tie('tree').map(text => `\\textit{${text.replace(/\n\n/g, ' ')}}`)), { maxLength: 5, depthIdentifier: 'group' }).map(parts => parts.join('')) }));
    // A group of its own is copied as it is, so every brace, command and word inside it is still there.
    fc.assert(fc.property(tree, text => {
      const source = `Start {${text}} end`;
      expect(roundtrip(source)).toBe(source);
    }), { seed: 20261222, numRuns: 500 });
  }, 20000);
});
