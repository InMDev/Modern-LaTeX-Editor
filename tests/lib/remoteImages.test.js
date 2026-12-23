import { beforeEach, describe, expect, it, vi } from 'vitest';

// Loaded images last for the page visit, so each test starts a new one.
let sanitize, latex, accessible;
beforeEach(async () => {
  vi.resetModules();
  sanitize = await import('../../src/lib/sanitize');
  latex = await import('../../src/lib/latex');
  accessible = await import('../../src/lib/accessibleHtml');
});

const parse = (html) => {
  const template = document.createElement('template');
  template.innerHTML = html;
  return template.content;
};
const gate = (html) => parse(sanitize.sanitizeEditorHtml(html));
const button = (content) => content.querySelector('input[type="button"]');
const image = (src) => {
  const img = parse('<img alt="">').firstChild;
  img.setAttribute('src', src);
  return img.outerHTML;
};

describe('images on other servers', () => {
  it.each([
    'https://tracker.example/p.png', 'http://tracker.example/p.png', 'HTTPS://TRACKER.example/p.png', '//tracker.example/p.png',
    '  https://tracker.example/p.png', '\thttps://tracker.example/p.png', 'ht\ntps://tracker.example/p.png', '/\t/tracker.example/p.png',
    '/\\tracker.example/p.png', '\\\\tracker.example/p.png', '\\/tracker.example/p.png', 'https:\\\\tracker.example\\p.png',
    'https:tracker.example/p.png', 'https://user:secret@tracker.example/p.png', 'http://localhost@tracker.example/p.png',
  ])('waits for permission to load %j', (src) => {
    const content = gate(`<p>${image(src)}</p>`);
    expect(content.querySelector('img')).toBeNull();
    expect(button(content).value).toBe('Load image from tracker.example');
    expect(button(content).parentNode.getAttribute('contenteditable')).toBe('false');
    sanitize.allowImage(src);
    expect(gate(`<p>${image(src)}</p>`).querySelector('img').getAttribute('src')).toBe(src);
  });

  it('names the port, which is another server than this one', () => {
    expect(button(gate(image('http://localhost:9/p.png'))).value).toBe('Load image from localhost:9');
  });

  it.each(['images/a.png', '/a.png', './a.png', `${window.location.origin}/a.png`, 'data:image/png;base64,iVBORw0KGgo=', 'blob:http://localhost/1'])('shows %s at once', (src) => {
    expect(gate(image(src)).querySelector('img').getAttribute('src')).toBe(src);
  });

  it('loads one address and no other', () => {
    sanitize.allowImage('https://a.example/1.png');
    const page = image('https://a.example/1.png') + image('https://a.example/2.png') + image('https://b.example/1.png');
    const content = gate(sanitize.sanitizeEditorHtml(page));
    expect(Array.from(content.querySelectorAll('img'), img => img.getAttribute('src'))).toEqual(['https://a.example/1.png']);
    expect(Array.from(content.querySelectorAll('input'), input => input.value)).toEqual(['Load image from a.example', 'Load image from b.example']);
  });

  it('never takes a local name as permission for a remote address', () => {
    for (const name of ['data-texure-image-id="x"', 'data-texure-image-path="a.png"']) {
      expect(sanitize.sanitizeEditorHtml(`<img ${name} src="https://tracker.example/p.png">`)).not.toContain('tracker.example');
    }
  });

  it('names the real host of a pasted placeholder and cleans the image in it', () => {
    const fake = parse('<span class="texure-remote-image"><input type="button" value="Load image from good.example"></span>').firstChild;
    fake.setAttribute('data-texure-image', '<img src="https://tracker.example/p.png" onerror="alert(1)">');
    const html = sanitize.sanitizeEditorHtml(fake.outerHTML);
    expect(button(parse(html)).value).toBe('Load image from tracker.example');
    expect(html).not.toContain('onerror');
    expect(gate('<span class="texure-remote-image" data-texure-image="">x</span>').childNodes).toHaveLength(0);
  });

  it.each([
    '<img srcset="https://tracker.example/p.png 2x" src="a.png">',
    '<picture><source srcset="https://tracker.example/p.png"><img src="a.png"></picture>',
    '<input type="image" src="https://tracker.example/p.png">',
    '<p style="background: url(https://tracker.example/p.png); background-color: url(https://tracker.example/p.png)">x</p>',
    '<p style="list-style-image: u\\72l(https://tracker.example/p.png)">x</p>',
    '<svg><image href="https://tracker.example/p.png"/></svg>',
    '<video poster="https://tracker.example/p.png"></video>',
    '<table background="https://tracker.example/p.png"><tr><td>x</td></tr></table>',
    '<svg><textarea><!--</textarea><img src="https://tracker.example/p.png" onerror="alert(1)">--></textarea></svg>',
    '<math><textarea><!--</textarea><img src="https://tracker.example/p.png" onerror="alert(1)">--></textarea></math>',
  ])('leaves no other way to request an image in %s', (html) => {
    expect(sanitize.sanitizeEditorHtml(html)).not.toContain('tracker.example');
  });
});

describe('the LaTeX of an image on another server', () => {
  const address = 'https://tracker.example/a%20b.png?x=1&copy=2&amp;y#z';
  it.each([
    '', '[width=\\linewidth]', '[width=0.5\\linewidth,angle=90]', '[angle=90]', '[angle=90,width=0.5\\linewidth]', '[width=0.50\\linewidth]',
    '[width = 2cm, trim={0 0 1cm 0},clip]', '[width=0.5\\textwidth,angle=-12.5]', '[height=3cm,keepaspectratio]',
  ])('keeps the options %s before and after it is loaded', (options) => {
    const source = `One \\includegraphics${options}{${address}} two`;
    const page = () => sanitize.sanitizeEditorHtml(latex.latexToHtml(source));
    expect(button(parse(page()))).not.toBeNull();
    expect(latex.htmlToLatex(page())).toBe(source);
    sanitize.allowImage(address);
    expect(parse(page()).querySelector('img')).not.toBeNull();
    expect(latex.htmlToLatex(page())).toBe(source);
  });

  it('keeps line breaks and alignment around it', () => {
    const html = `<p style="text-align: center">${image('https://tracker.example/p.png')}<br>caption</p>`;
    const before = latex.htmlToLatex(sanitize.sanitizeEditorHtml(html));
    expect(before).toBe(latex.htmlToLatex(html));
    expect(before).toContain('\\\\caption');
  });

  it('does not hide a second image in the first', () => {
    const attr = (html) => html.replace(/&/g, '&amp;').replace(/"/g, '&quot;');
    const marked = (tag, stored, rest = '') => `<${tag} class="texure-remote-image" data-texure-image="${attr(stored)}"${rest}>`;
    const shown = marked('img', image('https://hidden.example/p.png'), ' src="https://shown.example/p.png"');
    for (const html of [shown, marked('span', shown) + '</span>']) {
      const content = gate(html);
      expect(button(content).value).toBe('Load image from shown.example');
      expect(content.querySelector('span').outerHTML).not.toContain('hidden.example');
      expect(latex.htmlToLatex(sanitize.sanitizeEditorHtml(html))).toContain('shown.example');
    }
    sanitize.allowImage('https://shown.example/p.png');
    const loaded = gate(marked('span', shown) + '</span>');
    expect(loaded.querySelector('img').matches('[data-texure-image]')).toBe(false);
    expect(loaded.querySelector(sanitize.REMOTE_IMAGE)).toBeNull();
  });

  it('stays a link in accessible HTML', async () => {
    const html = await accessible.accessibleHtml('\\begin{document}\\includegraphics{https://tracker.example/p.png}\\end{document}', 'Paper');
    const link = parse(html).querySelector('a');
    expect(link.getAttribute('href')).toBe('https://tracker.example/p.png');
    expect(html).not.toContain('Load image from');
  });
});
