import columnStyles from './multicols.css?inline';
import katex from 'katex';
import { siunitxPreviewMode, siunitxMathTex } from './siunitx';
import { latexToHtml, numberFootnotes, readFootnote, splitLatexDocument } from './latex';
import { restoreStoredImages, sanitizeEditorHtml } from './sanitize';
import { getImageRecord } from './idb';

const readerStyles = columnStyles + `
body { max-width: 72ch; margin: 2rem auto; padding: 0 1rem; font: 1rem/1.6 system-ui, sans-serif; overflow-wrap: anywhere; }
pre, code, td { white-space: pre-wrap; tab-size: 4; }
table { border-collapse: collapse; }
td { padding: .25rem .5rem; border: 1px solid currentColor; }
img { max-width: 100%; height: auto; }
math[display="block"] { overflow-x: auto; }
:focus-visible { outline: 2px solid currentColor; outline-offset: 2px; }
`;

function fileDataUrl(blob) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(reader.result);
    reader.onerror = () => reject(reader.error);
    reader.readAsDataURL(blob);
  });
}

async function embedImage(img) {
  const id = img.getAttribute('data-texure-image-id');
  const src = img.getAttribute('src') || '';
  if (id) {
    const record = await getImageRecord(id);
    if (!record?.blob) throw new Error('An imported image is missing from this browser.');
    img.src = await fileDataUrl(record.blob);
    img.alt = img.alt || record.name || 'Imported image';
    return;
  }
  if (/^data:image\//i.test(src)) {
    img.alt = img.alt || 'Embedded image';
    return;
  }
  // A linked image cannot be made available offline without contacting its host.
  const label = img.alt || src || 'Unavailable image';
  if (/^https?:\/\//i.test(src)) {
    const link = document.createElement('a');
    link.href = src;
    link.textContent = 'View linked image: ' + label;
    img.replaceWith(link);
  } else {
    img.replaceWith(document.createTextNode('Image: ' + label));
  }
}

function exportEquation(widget, siunitx) {
  const source = decodeURIComponent(widget.dataset.latex);
  const rendering = document.createElement('template');
  try {
    const tex = siunitx === 'default' ? siunitxMathTex(source) ?? source : source;
    rendering.innerHTML = katex.renderToString(tex, {
      displayMode: widget.classList.contains('math-block'), output: 'mathml', trust: false,
    });
    const math = rendering.content.querySelector('math');
    if (tex !== source) math.querySelector('annotation').textContent = source;
    widget.replaceWith(math);
  } catch {
    const fallback = document.createElement('code');
    fallback.textContent = source;
    widget.replaceWith(fallback);
  }
}

async function readingContent(source, result, notes, siunitx) {
  const template = result.createElement('template');
  template.innerHTML = sanitizeEditorHtml(latexToHtml(source.toWellFormed(), siunitx));
  const content = template.content;
  restoreStoredImages(content);
  for (const widget of content.querySelectorAll('.texure-codeblock')) {
    const pre = result.createElement('pre');
    const code = result.createElement('code');
    code.textContent = widget.querySelector('textarea').value;
    pre.append(code);
    widget.replaceWith(pre);
  }
  for (const widget of content.querySelectorAll('.texure-tikz')) {
    const picture = widget.querySelector('img');
    if (picture) widget.replaceWith(picture);
    else {
      const code = result.createElement('code');
      code.textContent = JSON.parse(widget.dataset.texureSource);
      widget.replaceWith(code);
    }
  }
  for (const comment of content.querySelectorAll('.texure-comment')) comment.remove();
  for (const widget of content.querySelectorAll('.texure-custom-latex')) {
    const code = result.createElement('code');
    code.textContent = widget.querySelector('textarea')?.value || widget.textContent;
    widget.replaceWith(code);
  }
  for (const field of content.querySelectorAll('table.texure-table td textarea')) {
    field.replaceWith(result.createTextNode(field.value));
  }
  numberFootnotes(content);
  for (const marker of content.querySelectorAll('input.texure-footnote')) {
    const command = marker.dataset.texureLatex || '';
    const note = readFootnote(command);
    if (notes && note) {
      const position = result.createComment('');
      marker.replaceWith(position);
      notes.push({ position, number: marker.value, note });
    } else {
      const code = result.createElement('code');
      code.textContent = command;
      marker.replaceWith(code);
    }
  }
  for (const widget of content.querySelectorAll('.math-inline, .math-block')) exportEquation(widget, siunitx);
  for (const widget of content.querySelectorAll('[data-texure-latex]')) {
    if (['\\newpage', '\\clearpage'].includes(widget.dataset.texureLatex)) widget.replaceWith(result.createElement('hr'));
    else if (!widget.textContent.trim()) widget.remove();
  }
  for (const checkbox of content.querySelectorAll('input[type="checkbox"]')) {
    checkbox.replaceWith(result.createTextNode(checkbox.checked ? '☑ ' : '☐ '));
  }
  for (const field of content.querySelectorAll('input, textarea, select, button')) {
    field.replaceWith(result.createTextNode(field.value || field.textContent));
  }
  await Promise.all(Array.from(content.querySelectorAll('img'), embedImage));
  for (const element of content.querySelectorAll('*')) {
    const columnClass = ['texure-columns', 'texure-column-break'].find(name => element.classList.contains(name));
    for (const attribute of Array.from(element.attributes)) {
      if (/^(?:data-|aria-|class$|title$|role$|tabindex$|contenteditable$)/.test(attribute.name)) {
        element.removeAttribute(attribute.name);
      }
    }
    if (columnClass) element.className = columnClass;
  }

  return content;
}

export async function accessibleHtml(source, title) {
  const result = document.implementation.createHTMLDocument(title);
  result.documentElement.lang = document.documentElement.lang || 'en';
  const charset = result.createElement('meta');
  charset.setAttribute('charset', 'utf-8');
  const policy = result.createElement('meta');
  policy.httpEquiv = 'Content-Security-Policy';
  policy.content = "default-src 'none'; img-src data:; style-src 'unsafe-inline'; base-uri 'none'; form-action 'none'";
  const viewport = result.createElement('meta');
  viewport.name = 'viewport';
  viewport.content = 'width=device-width, initial-scale=1';
  const style = result.createElement('style');
  style.textContent = readerStyles;
  result.head.prepend(charset, policy, viewport);
  result.head.append(style);

  const notes = [];
  const { preamble, body } = splitLatexDocument(source);
  const siunitx = siunitxPreviewMode(preamble, body);
  const content = await readingContent(source, result, notes, siunitx);
  const main = result.createElement('main');
  main.id = 'document';
  main.append(content);
  const headings = main.querySelectorAll('h1,h2,h3,h4');
  if (headings.length) {
    const nav = result.createElement('nav');
    nav.setAttribute('aria-label', 'Contents');
    const list = result.createElement('ul');
    for (const [index, heading] of headings.entries()) {
      heading.id = 'section-' + (index + 1);
      const link = result.createElement('a');
      link.setAttribute('href', '#' + heading.id);
      const label = heading.cloneNode(true);
      label.querySelectorAll('annotation').forEach(node => node.remove());
      link.textContent = label.textContent.trim() || 'Section ' + (index + 1);
      const item = result.createElement('li');
      item.append(link);
      list.append(item);
    }
    const skip = result.createElement('a');
    skip.setAttribute('href', '#document');
    skip.textContent = 'Skip to document';
    nav.append(list);
    result.body.append(skip, nav);
  }
  if (notes.length) {
    const endnotes = result.createElement('section');
    endnotes.setAttribute('role', 'doc-endnotes');
    endnotes.setAttribute('aria-labelledby', 'footnotes-heading');
    const heading = result.createElement('h2');
    heading.id = 'footnotes-heading';
    heading.textContent = 'Footnotes';
    const list = result.createElement('ol');
    for (const [index, { position, number, note }] of notes.entries()) {
      // Explicit TeX labels may repeat, so link targets use document order.
      const item = result.createElement('li');
      item.id = 'footnote-' + (index + 1);
      item.tabIndex = -1;
      item.setAttribute('value', number);
      const reference = result.createElement('a');
      reference.id = 'footnote-ref-' + (index + 1);
      reference.setAttribute('href', '#' + item.id);
      reference.setAttribute('role', 'doc-noteref');
      reference.setAttribute('aria-label', 'Footnote ' + number);
      reference.textContent = number;
      const sup = result.createElement('sup');
      sup.append(reference);
      position.replaceWith(sup);
      item.append(note.raw ? await readingContent(note.text, result, null, siunitx) : note.text);
      const back = result.createElement('a');
      back.setAttribute('href', '#' + reference.id);
      back.setAttribute('role', 'doc-backlink');
      back.setAttribute('aria-label', 'Back to footnote reference ' + number);
      back.textContent = '↩';
      item.append(' ', back);
      list.append(item);
    }
    endnotes.append(heading, list);
    main.append(endnotes);
  }
  result.body.append(main);
  return '<!doctype html>\n' + result.documentElement.outerHTML;
}
