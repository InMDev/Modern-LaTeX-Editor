import { isColumnCount } from './customLatex';

const TABLE_TAGS = new Set(['table', 'tbody', 'tr', 'td']);

const ALLOWED_TAGS = new Set([
  'h1',
  'h2',
  'h3',
  'h4',
  'b',
  'strong',
  'i',
  'em',
  'u',
  'span',
  'div',
  'p',
  'ul',
  'ol',
  'li',
  'a',
  'img',
  'pre',
  'code',
  'br',
  'input',
  'textarea',
  'select',
  'option',
  'blockquote',
  // MathML (KaTeX accessibility tree) — keep these to avoid mangling output
  'math',
  'mrow',
  'mi',
  'mo',
  'mn',
  'mfrac',
  'msqrt',
  'mroot',
  'mstyle',
  'mspace',
  'mtd',
  'mtable',
  'mtr',
  'msup',
  'msub',
  'msubsup',
  'munderover',
  'munder',
  'mover',
  'mfenced',
  'semantics',
  'annotation',
  'mpadded',
  'menclose',
  'mglyph',
  'merror',
  'mlabeledtr',
]);

const GLOBAL_ATTRS = new Set([
  'class',
  'style',
  'contenteditable',
  'data-latex',
  'data-texure-math-delimiter',
  'data-texure-latex',
  'data-texure-source',
  'data-texure-tikz-offset',
  'data-texure-code-lang',
  'data-texure-code',
  'data-texure-code-options',
  'data-texure-image-id',
  'data-texure-image-path',
  'data-texure-temp-id',
  'data-texure-img-width',
  'data-texure-img-options',
  'data-texure-img-angle',
  'data-texure-img-x',
  'data-texure-img-y',
  'title',
  'aria-hidden',
  'aria-label',
  'role',
]);

const TAG_ATTRS = {
  a: new Set(['href', 'data-texure-href', 'target', 'rel', ...GLOBAL_ATTRS]),
  img: new Set(['src', 'alt', ...GLOBAL_ATTRS]),
  input: new Set(['type', 'disabled', 'value', ...GLOBAL_ATTRS]),
  textarea: new Set(['value', 'wrap', 'rows', 'spellcheck', ...GLOBAL_ATTRS]),
  select: new Set(['value', ...GLOBAL_ATTRS]),
  option: new Set(['value', 'selected', ...GLOBAL_ATTRS]),
  // Allow a conservative set of MathML attributes used by KaTeX
  math: new Set(['xmlns', 'display', 'overflow', ...GLOBAL_ATTRS]),
  mrow: new Set(['displaystyle', 'scriptlevel', ...GLOBAL_ATTRS]),
  mi: new Set(['mathvariant', 'mathsize', ...GLOBAL_ATTRS]),
  mo: new Set(['stretchy', 'fence', 'separator', 'lspace', 'rspace', 'accent', ...GLOBAL_ATTRS]),
  mn: new Set([...GLOBAL_ATTRS]),
  mfrac: new Set(['linethickness', ...GLOBAL_ATTRS]),
  msqrt: new Set([...GLOBAL_ATTRS]),
  mroot: new Set([...GLOBAL_ATTRS]),
  mstyle: new Set(['displaystyle', 'scriptlevel', 'mathvariant', 'mathsize', ...GLOBAL_ATTRS]),
  mspace: new Set(['width', 'height', 'depth', ...GLOBAL_ATTRS]),
  mtd: new Set(['rowspan', 'columnspan', ...GLOBAL_ATTRS]),
  mtable: new Set(['rowspacing', 'columnspacing', ...GLOBAL_ATTRS]),
  mtr: new Set([...GLOBAL_ATTRS]),
  msup: new Set([...GLOBAL_ATTRS]),
  msub: new Set([...GLOBAL_ATTRS]),
  msubsup: new Set([...GLOBAL_ATTRS]),
  munderover: new Set([...GLOBAL_ATTRS]),
  munder: new Set([...GLOBAL_ATTRS]),
  mover: new Set([...GLOBAL_ATTRS]),
  mfenced: new Set(['open', 'close', 'separators', ...GLOBAL_ATTRS]),
  semantics: new Set([...GLOBAL_ATTRS]),
  annotation: new Set(['encoding', ...GLOBAL_ATTRS]),
};

const BASE_ALLOWED_STYLES = new Set([
  'color',
  'background-color',
  'text-align',
  'font-family',
  'font-size',
  'width',
  'height',
  'max-width',
  'margin-left',
  'margin-right',
  'margin-top',
  'margin-bottom',
  'padding-left',
  'padding-right',
  'text-indent',
  'font-weight',
  'font-style',
  'column-count',
]);

// Exact keywords only: these values are copied into the editor and back into LaTeX.
const EXACT_STYLE_VALUES = {
  'font-weight': /^(?:normal|bold|bolder|lighter|[1-9]00)$/,
  'font-style': /^(?:normal|italic|oblique)$/,
};

// KaTeX relies on a small set of inline styles for vertical layout (fractions, scripts, radicals).
// We allow these only for nodes inside a `.katex` subtree.
const KATEX_ALLOWED_STYLES = new Set([
  ...BASE_ALLOWED_STYLES,
  'height',
  'width',
  'min-width',
  'vertical-align',
  'top',
  'bottom',
  'margin-left',
  'margin-right',
  'margin-top',
  'margin-bottom',
  'padding-left',
  'border-bottom-width',
  'border-width',
  'border-style',
]);

const KATEX_LENGTH_PROPS = new Set([
  'height',
  'width',
  'min-width',
  'vertical-align',
  'top',
  'bottom',
  'margin-left',
  'margin-right',
  'margin-top',
  'margin-bottom',
  'padding-left',
  'border-bottom-width',
  'border-width',
]);

const SAFE_URL_RE = /^(https?:|mailto:|tel:|#|\/|\.{1,2}\/)/i;
// Allow: https, blob URLs, absolute/relative paths, and data:image.
// For local project assets (e.g. `images/a.png`), allow simple relative paths that do not contain a scheme (`:`).
const SAFE_IMG_SRC_RE = /^(https?:|blob:|\/|\.{1,2}\/|data:image\/(png|jpeg|jpg|gif|webp|svg\+xml);|[a-z0-9][^:\s]*$)/i;

const SAFE_LENGTH_RE = /^-?(?:\d+|\d*\.\d+)(?:em|ex|mu|pt|px|in|rem|%)$/i;
const SAFE_ZERO_RE = /^-?0(?:\.0+)?$/;
const isSafeLength = (value) => SAFE_ZERO_RE.test(value) || SAFE_LENGTH_RE.test(value);

// A browser writes the four margins of a formatted paragraph as one declaration.
const splitMargin = (part) => {
  const values = /^\s*margin\s*:\s*(\S+(?:\s+\S+){0,3})\s*$/i.exec(part)?.[1].split(/\s+/);
  if (!values) return part;
  const [top, right = top, bottom = top, left = right] = values;
  return [`margin-top: ${top}`, `margin-right: ${right}`, `margin-bottom: ${bottom}`, `margin-left: ${left}`];
};

const sanitizeStyle = (styleText, { allowKatex = false } = {}) => {
  if (!styleText) return '';
  const allowedStyles = allowKatex ? KATEX_ALLOWED_STYLES : BASE_ALLOWED_STYLES;
  const out = [];
  for (const part of styleText.split(';').flatMap(splitMargin)) {
    const [rawProp, ...rawValParts] = part.split(':');
    const prop = (rawProp || '').trim().toLowerCase();
    const value = rawValParts.join(':').trim();
    if (!prop || !value) continue;
    if (!allowedStyles.has(prop)) continue;
    if (prop === 'column-count' && !isColumnCount(value)) continue;
    if (EXACT_STYLE_VALUES[prop]) {
      const keyword = value.toLowerCase();
      if (EXACT_STYLE_VALUES[prop].test(keyword)) out.push(`${prop}: ${keyword}`);
      continue;
    }
    if (/[<>]/.test(value)) continue;
    if (/url\s*\(|expression\s*\(/i.test(value)) continue;

    if (allowKatex) {
      if (KATEX_LENGTH_PROPS.has(prop) && !isSafeLength(value)) continue;
      if (prop === 'border-style' && value.toLowerCase() !== 'solid') continue;
    } else {
      if (
        (prop === 'width' ||
          prop === 'height' ||
          prop === 'margin-left' ||
          prop === 'margin-right' ||
          prop === 'margin-top' ||
          prop === 'margin-bottom' ||
          prop === 'padding-left' ||
          prop === 'padding-right' ||
          prop === 'text-indent') &&
        !isSafeLength(value)
      ) continue;
    }

    out.push(`${prop}: ${value}`);
  }
  return out.join('; ');
};

export const isSafeHref = (href) => typeof href === 'string' && SAFE_URL_RE.test(href.trim());
export const isSafeImgSrc = (src) => typeof src === 'string' && SAFE_IMG_SRC_RE.test(src.trim());

// Addresses on other servers that the reader asked for. They last until the page is closed.
const allowedImages = new Set();

// The address as the browser would request it, or null when it stays on this server.
const remoteAddress = (address) => {
  try {
    const url = new URL(address, document.baseURI);
    return /^https?:$/.test(url.protocol) && url.origin !== new URL(document.baseURI).origin ? url : null;
  } catch {
    return null;
  }
};

export const allowImage = (address) => {
  const url = remoteAddress(address);
  if (url) allowedImages.add(url.href);
};

export const REMOTE_IMAGE = 'span.texure-remote-image[data-texure-image]';

// The image that a placeholder stands for, in an inert document where nothing is requested.
export const storedImage = (placeholder) => {
  const template = document.createElement('template');
  template.innerHTML = placeholder.getAttribute('data-texure-image');
  return template.content.querySelector('img');
};

// Only for the content of a template: on the page this would request every image.
export const restoreStoredImages = (content) => {
  for (const placeholder of content.querySelectorAll(REMOTE_IMAGE)) placeholder.replaceWith(storedImage(placeholder) ?? '');
};

// Chromium deletes a span that is not editable as one character, but not a button by itself.
const imagePlaceholder = (img, host) => {
  const placeholder = document.createElement('span');
  placeholder.className = 'texure-remote-image';
  placeholder.setAttribute('contenteditable', 'false');
  placeholder.setAttribute('data-texure-image', img.outerHTML);
  const button = document.createElement('input');
  button.setAttribute('type', 'button');
  button.setAttribute('value', `Load image from ${host}`);
  placeholder.append(button);
  return placeholder;
};

const unwrapElement = (el) => {
  const parent = el.parentNode;
  while (el.firstChild) parent.insertBefore(el.firstChild, el);
  parent.removeChild(el);
};

export const sanitizeEditorHtml = (html) => {
  if (!html) return '';
  const template = document.createElement('template');
  template.innerHTML = html;
  // Placeholders are written again below, so pasted markup cannot name one host and load from another.
  restoreStoredImages(template.content);

  const walker = document.createTreeWalker(template.content, NodeFilter.SHOW_ELEMENT);
  const toProcess = [];
  let cur = walker.nextNode();
  while (cur) {
    toProcess.push(cur);
    cur = walker.nextNode();
  }

  for (const el of toProcess) {
    const tag = el.tagName.toLowerCase();

    const tablePart = TABLE_TAGS.has(tag) && el.closest('table')?.classList.contains('texure-table');
    if (!ALLOWED_TAGS.has(tag) && !tablePart) {
      // Drop outright-dangerous tags; unwrap unknown tags.
      if (tag === 'script' || tag === 'style' || tag === 'iframe' || tag === 'object') {
        el.remove();
      } else {
        unwrapElement(el);
      }
      continue;
    }

    // Inside SVG or MathML a textarea holds markup, which would come alive when the result is parsed as HTML.
    if (tag === 'textarea' && !(el instanceof HTMLTextAreaElement)) {
      el.remove();
      continue;
    }

    const address = tag === 'img' && !el.hasAttribute('data-texure-image-id')
      ? el.getAttribute('data-texure-image-path') ?? el.getAttribute('src') : null;
    const remote = address && remoteAddress(address);

    // Strip event handlers + unknown attrs.
    const allowedAttrs = TAG_ATTRS[tag] || GLOBAL_ATTRS;
    for (const attr of Array.from(el.attributes)) {
      const name = attr.name.toLowerCase();
      const value = attr.value;

      if (name === 'tabindex' && value === '-1' && tag === 'div' && el.classList.contains('texure-codeblock')) continue;
      if (name.startsWith('on')) {
        el.removeAttribute(attr.name);
        continue;
      }
      if (!allowedAttrs.has(name)) {
        el.removeAttribute(attr.name);
        continue;
      }
      if (name === 'href' && !isSafeHref(value)) {
        el.removeAttribute(attr.name);
        continue;
      }
      if (name === 'src' && !remote && (!isSafeImgSrc(value) || remoteAddress(value))) {
        el.removeAttribute(attr.name);
        continue;
      }
      if (name === 'style') {
        const allowKatex = !!(el.closest?.('.katex'));
        const sanitized = sanitizeStyle(value, { allowKatex });
        if (sanitized) el.setAttribute('style', sanitized);
        else el.removeAttribute('style');
        continue;
      }
      if (name === 'target') {
        // Only allow safe browsing contexts.
        if (value !== '_blank') el.removeAttribute('target');
        continue;
      }
      if (name === 'rel') {
        // Normalize rel to safe defaults when target is _blank.
        // (If target isn't _blank, rel isn't needed.)
        continue;
      }
      if (name === 'contenteditable') {
        // Only allow explicit false; never allow true on inner nodes.
        if (String(value).toLowerCase() !== 'false') el.setAttribute('contenteditable', 'false');
        continue;
      }
    }

    // An HTML parser consumes the first newline after a textarea's start tag.
    if (tag === 'textarea' && el.textContent.startsWith('\n')) el.prepend('\n');
    if (tag === 'a' && el.getAttribute('target') === '_blank') {
      el.setAttribute('rel', 'noopener noreferrer');
    } else if (tag === 'a') {
      el.removeAttribute('rel');
    }
    if (remote) {
      el.setAttribute('src', address);
      el.removeAttribute('data-texure-image-path');
      if (!allowedImages.has(remote.href)) el.replaceWith(imagePlaceholder(el, remote.host));
    }
  }

  return template.innerHTML;
};

const SUSPICIOUS_RE = /<\s*script|\bon\w+\s*=|javascript:|data:text\/html|<\s*iframe|<\s*object/i;

export const maybeSanitizeEditorHtml = (html) => {
  if (!html) return '';
  if (!SUSPICIOUS_RE.test(html)) return html;
  return sanitizeEditorHtml(html);
};
