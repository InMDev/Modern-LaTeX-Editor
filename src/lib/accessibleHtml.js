import katex from 'katex';
import { latexToHtml } from './latex';
import { sanitizeEditorHtml } from './sanitize';
import { getImageRecord } from './idb';

const readerStyles = `
body { max-width: 72ch; margin: 2rem auto; padding: 0 1rem; font: 1rem/1.6 system-ui, sans-serif; overflow-wrap: anywhere; }
pre { white-space: pre-wrap; tab-size: 4; }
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

function exportEquation(widget) {
  const source = decodeURIComponent(widget.dataset.latex);
  const rendering = document.createElement('template');
  try {
    rendering.innerHTML = katex.renderToString(source, {
      displayMode: widget.classList.contains('math-block'), output: 'mathml', trust: false,
    });
    widget.replaceWith(rendering.content.querySelector('math'));
  } catch {
    const fallback = document.createElement('code');
    fallback.textContent = source;
    widget.replaceWith(fallback);
  }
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

  const template = result.createElement('template');
  template.innerHTML = sanitizeEditorHtml(latexToHtml(source.toWellFormed()));
  const content = template.content;
  for (const widget of content.querySelectorAll('.texure-codeblock')) {
    const pre = result.createElement('pre');
    const code = result.createElement('code');
    code.textContent = widget.querySelector('textarea').value;
    pre.append(code);
    widget.replaceWith(pre);
  }
  for (const widget of content.querySelectorAll('.math-inline, .math-block')) exportEquation(widget);
  for (const widget of content.querySelectorAll('[data-texure-latex]')) {
    if (widget.dataset.texureLatex === '\\newpage') widget.replaceWith(result.createElement('hr'));
    else if (!widget.textContent.trim()) widget.remove();
  }
  for (const checkbox of content.querySelectorAll('input[type="checkbox"]')) {
    checkbox.replaceWith(result.createTextNode(checkbox.checked ? '☑ ' : '☐ '));
  }
  await Promise.all(Array.from(content.querySelectorAll('img'), embedImage));
  for (const element of content.querySelectorAll('*')) {
    for (const attribute of Array.from(element.attributes)) {
      if (/^(?:data-|aria-|class$|title$|role$|tabindex$|contenteditable$)/.test(attribute.name)) {
        element.removeAttribute(attribute.name);
      }
    }
  }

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
  result.body.append(main);
  return '<!doctype html>\n' + result.documentElement.outerHTML;
}
