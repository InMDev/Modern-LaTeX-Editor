// LaTeX helpers and WASM compiler integration
import katex from 'katex';
import { siunitxPreviewMode, siunitxCommandTex, siunitxMathTex } from './siunitx';
import { parseTikz } from './tikz';
import { tikzDescription, tikzSvg } from './tikzDrawing';
import { escapeLatex } from './latexText';
import { parseSpreadsheet, spreadsheetHtml, spreadsheetLatex } from './spreadsheet';
import { codeSpanAt, customLatexRanges, findCodeSpans, findScopedGroupEnd, footnoteEnd, footnoteHead, isColumnCount, mapCustomLatex } from './customLatex';
import { REMOTE_IMAGE, isSafeHref, isSafeImgSrc, storedImage } from './sanitize';
import { cssLengthToTex, paragraphCss, paragraphTexLengths, writeParagraphGroup } from './paragraphFormat';
import { CODE_ENVIRONMENT_RE, CODE_LANGUAGES, listingOptions, normalizeCodeLanguage, parseListing } from './codeBlock';

// Env flags (evaluated at module load)
const WASM_MODULE = import.meta.env.VITE_WASM_LATEX_MODULE; // optional ESM module id or URL

const escapeHtml = (text) => {
  return String(text)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
};

export function tikzImage(source) {
  const model = parseTikz(source);
  if (!model) return null;
  return {
    alt: 'TikZ diagram: ' + (model.elements.map(tikzDescription).join(', ') || 'empty'),
    src: 'data:image/svg+xml;charset=utf-8,' + encodeURIComponent(tikzSvg(model)),
  };
}

function tikzWidgetContent(source, allowVisual) {
  const picture = allowVisual && tikzImage(source);
  if (!picture) return '<span>TikZ preview unavailable for this syntax.</span><input type="button" value="Edit TikZ code">';
  return `<img src="${picture.src}" alt="${escapeHtml(picture.alt)}"><input type="button" value="Edit TikZ diagram">`;
}

const toSafeCssLength = (raw) => {
  const s = String(raw).trim();
  if (!s) return null;
  // Keep a conservative subset that maps cleanly between LaTeX and CSS.
  if (/^-?(?:\d+|\d*\.\d+)(?:em|ex|pt|px|rem|%|cm|mm|in)$/i.test(s)) return s;
  return null;
};

export const buildCodeBlockHtml = (lang, code, options = [], tempId = '') => {
  const language = normalizeCodeLanguage(lang);
  const languages = Array.from(CODE_LANGUAGES);
  if (!CODE_LANGUAGES.has(language)) languages.push([language, language]);
  const choices = languages.map(([id, label]) =>
    `<option value="${escapeHtml(id)}"${id === language ? ' selected' : ''}>${escapeHtml(label)}</option>`
  ).join('');
  const listing = options.length ? ` data-texure-code-options="${escapeHtml(`[${options.join(',')}]`)}"` : '';
  const temp = tempId ? ` data-texure-temp-id="${escapeHtml(tempId)}"` : '';
  return [
    `<div class="texure-codeblock not-prose" role="group" aria-label="Code block" tabindex="-1" contenteditable="false" data-texure-code-lang="${escapeHtml(language)}" data-texure-code="${encodeURIComponent(code.toWellFormed())}"${listing}${temp}>`,
    `<select class="texure-code-lang" aria-label="Programming language" title="Programming language">${choices}</select>`,
    `<textarea class="texure-code-input" aria-label="Code" title="Press Escape to select the block, then Backspace or Delete to remove it" spellcheck="false" wrap="off" rows="${code.split('\n').length}">${code.startsWith('\n') ? '\n' : ''}${escapeHtml(code)}</textarea>`,
    '</div>',
  ].join('');
};

const unescapeLatex = (text) => {
  return text
    .replace(/\\textbackslash\{\}/g, '\\')
    .replace(/\\\{/g, '{')
    .replace(/\\\}/g, '}')
    .replace(/\\\$/g, '$')
    .replace(/\\&/g, '&')
    .replace(/\\#/g, '#')
    .replace(/\\%/g, '%')
    .replace(/\\_/g, '_')
    .replace(/\\textasciicircum\{\}/g, '^')
    .replace(/\\textasciitilde\{\}/g, '~');
};

// Small fetch helper with timeout
const fetchWithTimeout = (url, options = {}, timeoutMs = 10000) => {
  const controller = new AbortController();
  const id = setTimeout(() => controller.abort(), timeoutMs);
  const opts = { ...options, signal: controller.signal };
  return fetch(url, opts).finally(() => clearTimeout(id));
};

// Safe JSON reader that forces text read on failure
const readJSONSafe = async (res) => {
  try {
    const text = await res.text();
    try {
      return JSON.parse(text);
    } catch {
      if (!res.ok) {
        return { status: 'error', log: text };
      }
      return null;
    }
  } catch (e) {
    return { status: 'error', log: 'Network response could not be read.' };
  }
};

const findGroupEnd = (s, open) => {
  let depth = 0;
  for (let k = open; k < s.length; k += 1) {
    const ch = s[k];
    if (ch === '\\') { k += 1; continue; }
    if (ch === '{') depth += 1;
    else if (ch === '}') {
      depth -= 1;
      if (depth === 0) return k;
    }
  }
  return -1;
};

// `head` must match everything up to (not including) the body's opening brace.
const replaceBraced = (input, head, render) => {
  const s = String(input || '');
  const re = new RegExp(head.source, 'g');
  let out = '';
  let last = 0;
  let m;
  while ((m = re.exec(s))) {
    const open = re.lastIndex;
    if (s[open] !== '{') continue;
    const end = findGroupEnd(s, open);
    if (end < 0) break;
    out += s.slice(last, m.index) + render(replaceBraced(s.slice(open + 1, end), head, render), m);
    last = end + 1;
    re.lastIndex = last;
  }
  return out + s.slice(last);
};

export const buildFootnoteHtml = (command) => {
  // HTML normalizes carriage returns in attributes. Save the original only when that changes the note.
  const original = command.includes('\r') ? ` data-texure-source="${escapeHtml(JSON.stringify(command))}"` : '';
  return `<input type="button" class="texure-footnote" contenteditable="false" data-texure-latex="${escapeHtml(command)}"${original}>`;
};

export function numberFootnotes(root) {
  let automatic = 0;
  for (const marker of root.querySelectorAll('input.texure-footnote')) {
    const head = footnoteHead(marker.getAttribute('data-texure-latex'));
    const number = head?.[1] ?? String(++automatic);
    if (marker.value !== number) marker.value = number;
    marker.setAttribute('aria-label', `Edit footnote ${number}`);
  }
}

// The dialog offers plain text for escaped prose and preserves authored LaTeX in formatted notes.
export function readFootnote(command) {
  const head = footnoteHead(command);
  if (!head || footnoteEnd(command, head[0].length - 1) !== command.length - 1) return null;
  const body = command.slice(head[0].length, -1);
  const plain = unescapeLatex(body);
  const raw = escapeLatex(plain) !== body;
  return { prefix: head[0], text: raw ? body : plain, raw };
}

// The innermost alignment environment open at `at`, outside code spans.
const ALIGN_ENV_TAG_RE = /\\(begin|end)\{(flushleft|center|flushright|justify)\}/g;
const enclosingAlignEnv = (s, at, spans) => {
  const open = [];
  for (const m of s.slice(0, at).matchAll(ALIGN_ENV_TAG_RE)) {
    if (codeSpanAt(spans, m.index)) continue;
    if (m[1] === 'begin') open.push(m[2]);
    else if (open.at(-1) === m[2]) open.pop();
  }
  return open.at(-1) || null;
};
// An unbalanced group is left as literal text rather than guessing where it ends.
// `opened(id)` gives the group that the source scanner found at a placeholder.
const replaceParagraphGroups = (input, opened, render) => {
  const s = String(input || '');
  if (!/\\leftskip|__PROTECTED_BLOCK_/.test(s)) return s;
  const spans = findCodeSpans(s);
  // Local regex: render() recurses into this function.
  const head = /\{\\(leftskip\s*=|advance\\leftskip\s+by)\s*([^}]+?)\\relax|__PROTECTED_BLOCK_(\d+)__/g;
  let out = '';
  let last = 0;
  let m;
  while ((m = head.exec(s))) {
    if (m[3]) {
      const found = opened(m[3]);
      const close = found ? s.indexOf(found.close, head.lastIndex) : -1;
      if (close < 0) continue;
      const end = close + found.close.length;
      out += s.slice(last, m.index) + render(found.group, s.slice(head.lastIndex, close), s.slice(m.index, end), enclosingAlignEnv(s, m.index, spans));
      last = end;
      head.lastIndex = last;
      continue;
    }
    const inCode = codeSpanAt(spans, m.index);
    if (inCode) { head.lastIndex = inCode[1]; continue; }
    // An odd run of backslashes escapes the brace (`\{`); an even run is line breaks before a real group.
    let slashes = 0;
    while (s[m.index - 1 - slashes] === '\\') slashes += 1;
    if (slashes % 2) continue;
    const end = findScopedGroupEnd(s, m.index, spans);
    if (end < 0) continue;
    const body = s.slice(head.lastIndex, end);
    const par = body.match(/\\par\s*$/);
    if (!par) continue;
    const group = { lengths: { left: m[2] }, relative: { left: m[1].startsWith('advance') } };
    out += s.slice(last, m.index) + render(group, body.slice(0, par.index), s.slice(m.index, end + 1), enclosingAlignEnv(s, m.index, spans));
    last = end + 1;
    head.lastIndex = last;
  }
  return out + s.slice(last);
};

const escapeHtmlText = (text) => String(text).replace(/[&<>"]/g, (c) => (
  c === '&' ? '&amp;' : c === '<' ? '&lt;' : c === '>' ? '&gt;' : '&quot;'
));

const addInlineStyle = (html, css) => html.replace(/^<([a-zA-Z][a-zA-Z0-9]*)([^>]*)>/, (open, tag, attrs) => {
  const styled = attrs.match(/\sstyle="([^"]*)"/);
  if (!styled) return `<${tag}${attrs} style="${css}">`;
  const merged = `${styled[1].replace(/;?\s*$/, '')}; ${css}`;
  return `<${tag}${attrs.replace(styled[0], ` style="${merged}"`)}>`;
});

const PARAGRAPH_BLOCK_TAGS = new Set(['p', 'div', 'h1', 'h2', 'h3', 'h4', 'ul', 'ol', 'blockquote', 'pre', 'table']);
const VOID_TAGS = new Set(['br', 'img', 'input', 'hr']);

// Splits converted (still placeholder-bearing) content into top-level segments.
// Runs of inline content become paragraphs; block elements stay standalone.
const splitParagraphSegments = (content, isBlockPlaceholder) => {
  const s = String(content || '');
  const re = /<(\/?)([a-zA-Z][a-zA-Z0-9]*)\b[^>]*>|__PROTECTED_BLOCK_(\d+)__|\n[ \t]*(?:\n[ \t]*)+|\\par(?![A-Za-z@])/g;
  const segments = [];
  const stack = [];
  let run = '';
  let block = null;
  let last = 0;
  let m;
  const flush = () => {
    const html = run.trim();
    if (html) segments.push({ kind: 'run', html });
    run = '';
  };
  const append = (text) => {
    if (block) block.html += text;
    else run += text;
  };
  while ((m = re.exec(s))) {
    append(s.slice(last, m.index));
    last = re.lastIndex;
    const token = m[0];
    const [, closing, rawTag, placeholder] = m;
    if (rawTag) {
      const tag = rawTag.toLowerCase();
      if (closing) {
        append(token);
        const idx = stack.lastIndexOf(tag);
        if (idx >= 0) stack.length = idx;
        if (block && stack.length === 0) {
          segments.push(block);
          block = null;
        }
      } else if (VOID_TAGS.has(tag) || token.endsWith('/>')) {
        append(token);
      } else {
        if (!stack.length && PARAGRAPH_BLOCK_TAGS.has(tag)) {
          flush();
          block = { kind: tag, html: '' };
        }
        append(token);
        stack.push(tag);
      }
    } else if (placeholder != null) {
      if (!stack.length && isBlockPlaceholder(Number(placeholder))) {
        flush();
        segments.push({ kind: 'block', html: token });
      } else {
        append(token);
      }
    } else if (stack.length) {
      append(token);
    } else {
      flush();
    }
  }
  append(s.slice(last));
  if (block) segments.push(block);
  flush();
  return segments;
};

const ALIGN_ENVS = [
  ['flushleft', 'left'],
  ['center', 'center'],
  ['flushright', 'right'],
  ['justify', 'justify'],
];

const ENV_BY_ALIGN = new Map(ALIGN_ENVS.map(([env, align]) => [align, env]));
const ALIGN_BY_ENV = new Map(ALIGN_ENVS);

const HAS_TEXT_ALIGN_RE = /^<[a-zA-Z][a-zA-Z0-9]*[^>]*\sstyle="[^"]*text-align:/;

const CHECKBOX_MARKER = '\\item[$\\square$]';
// A marker is only an item when it is not inside \verb, a comment, math or \texttt; those are matched whole and kept.
const CHECKBOX_SCOPE_RE = /\\item\[\$\\square\$\]|\\verb\*?([^\sA-Za-z*])[^\n]*?\1|\\[\\%$]|%[^\n]*|\\\[[\s\S]*?\\\]|\$\$[\s\S]*?\$\$|\$(?:\\[\s\S]|[^$\\])+?\$|\\texttt\{[^{}]*\}/g;

// Item boundaries are `\item` outside \verb and comments (math and code are already placeholders here).
const LIST_ITEM_SCOPE_RE = /\\item(?![A-Za-z@])|\\verb\*?([^\sA-Za-z*])[^\n]*?\1|\\[\\%]|%[^\n]*/g;
const splitListItems = (inner) => {
  const parts = [];
  let last = 0;
  for (const m of inner.matchAll(LIST_ITEM_SCOPE_RE)) {
    if (m[0] !== '\\item') continue;
    parts.push(inner.slice(last, m.index));
    last = m.index + m[0].length;
  }
  parts.push(inner.slice(last));
  return parts;
};

const PLAIN_TEXTTT_RE = /^(?:[^\\{}]|\\[{}$&#%_]|\\(?:textbackslash|textasciicircum|textasciitilde)\{\})*$/;

// Total absolute indents (px, or null when font-relative) and alignment environment across the recursive body conversions.
let enclosing = { left: { unit: null, value: 0 }, right: { unit: null, value: 0 }, env: null };
// Inside these, \leftskip or \rightskip holds the alignment glue, which an absolute assignment replaces.
const GLUE_ENVS = { left: ['center', 'flushright'], right: ['center', 'flushleft'] };
// 1pt ≈ 1.333px, as everywhere in the editor.
const PX_PER_UNIT = { px: 1, pt: 4 / 3, in: 72.27 * (4 / 3), cm: (72.27 / 2.54) * (4 / 3), mm: (72.27 / 25.4) * (4 / 3) };
// Absolute units share px; em and ex each only combine with themselves.
const toIndentMeasure = (len) => {
  const m = String(len).trim().match(/^(-?(?:\d+|\d*\.\d+))\s*(pt|px|cm|mm|in|em|ex)\s*$/i);
  if (!m) return null;
  const unit = m[2].toLowerCase();
  return PX_PER_UNIT[unit] ? { unit: 'px', value: Number(m[1]) * PX_PER_UNIT[unit] } : { unit, value: Number(m[1]) };
};
const addMeasure = (a, b) => {
  if (!a || !b) return null;
  if (a.value === 0) return b;
  if (b.value === 0) return a;
  return a.unit === b.unit ? { unit: a.unit, value: a.value + b.value } : null;
};
// Typing in the source converts the whole document again, and its equations are most of that work. Keeps those of the last
// page only, because every key typed in an equation makes another one.
let lastEquations = new Map();
let equations = null;
const renderMath = (math, displayMode) => {
  const key = displayMode + math;
  try {
    const html = equations?.get(key) ?? lastEquations.get(key) ??
      katex.renderToString(math, { displayMode, throwOnError: false, trust: false });
    equations?.set(key, html);
    return html;
  } catch {
    return '<span class="text-red-500">Error</span>';
  }
};

// What the image controls write for a fraction of the line width and an angle.
const imageOptions = (width, angle) => {
  const opts = [Number.isFinite(width) && width > 0 && Math.abs(width - 1) >= 1e-6 ? `width=${width}\\linewidth` : 'width=\\linewidth'];
  if (Number.isFinite(angle) && Math.abs(angle) > 1e-6) opts.push(`angle=${angle}`);
  return opts.join(',');
};

const convertLatexSegments = (input, protectedBlocks, reserved, siunitx, nested = false, allowTikz = true) => {
  let content = String(input || '');

  const TEXURE_IMAGE_PREFIX = 'texure-image:';
  const TRANSPARENT_GIF =
    'data:image/gif;base64,R0lGODlhAQABAIAAAAAAAP///ywAAAAAAQABAAACAUwAOw==';

  const imageHtml = (path, attrs) => {
    const safe = (text) => text.replace(/"/g, '&quot;');
    return path.startsWith(TEXURE_IMAGE_PREFIX)
      ? `<img src="${TRANSPARENT_GIF}" data-texure-image-id="${safe(path.slice(TEXURE_IMAGE_PREFIX.length).trim())}" ${attrs} alt="" style="max-width:100%" />`
      : `<img src="${safe(path)}" ${isSafeImgSrc(path) ? '' : `data-texure-image-path="${safe(path)}" `}${attrs} style="max-width:100%" />`;
  };

  const protect = (str, block = false, source) => {
    while (reserved.has(protectedBlocks.length)) protectedBlocks.push(null);
    protectedBlocks.push({ html: str, block, source });
    return `__PROTECTED_BLOCK_${protectedBlocks.length - 1}__`;
  };
  const protectBlock = (str) => protect(str, true);
  const mathWidget = (source, block, tex = source, delimiter = '', original = source) => {
    const tag = block ? 'div' : 'span';
    const type = block ? 'math-block my-4 text-center py-2' : 'math-inline px-1';
    const marker = delimiter ? ` data-texure-math-delimiter="${delimiter}"` : '';
    return protect(`<${tag} class="${type} not-prose cursor-pointer hover:bg-blue-50 transition-colors rounded" contenteditable="false" data-latex="${encodeURIComponent(source)}"${marker}>${renderMath(tex, block)}</${tag}>`, block, original);
  };
  const checkboxIds = new Set();
  const checkboxToken = () => {
    const token = protect('<input type="checkbox" disabled>');
    checkboxIds.add(protectedBlocks.length - 1);
    return token;
  };
  const placeholderId = (text) => {
    const m = String(text).match(/^__PROTECTED_BLOCK_(\d+)__$/);
    return m ? Number(m[1]) : null;
  };

  const customWidget = (source, label) => protect(`<span class="texure-custom-latex" contenteditable="false" data-texure-source="${escapeHtml(JSON.stringify(source))}"><textarea aria-label="${label}" spellcheck="false" rows="${source.split(/\r\n?|\n/).length}">${escapeHtml(source)}</textarea></span>`, false, source);

  if (!nested) {
    const groups = [];
    content = mapCustomLatex(content, (text) => text.replace(/\r\n?/g, '\n'), (source, block, kind, start, group) => {
      if (kind === 'paragraph-open') {
        const token = customWidget(source, 'Custom LaTeX command');
        groups.push(protectedBlocks[protectedBlocks.length - 1].opened = { group });
        return token;
      }
      if (kind === 'paragraph-close') return groups.pop().close = customWidget(source, 'Custom LaTeX command');
      if (kind === 'tikz') {
        const encoded = escapeHtml(JSON.stringify(source));
        return protect(`<span class="texure-tikz" contenteditable="false" data-texure-source="${encoded}" data-texure-tikz-offset="${start}">${tikzWidgetContent(source, allowTikz)}</span>`, false, source);
      }
      if (kind === 'column-break') return protect('<div class="texure-column-break" contenteditable="false" aria-label="Column break"></div>', true, source);
      if (kind === 'footnote') return protect(buildFootnoteHtml(source), false, source);
      if (kind === 'comment') {
        const text = source.trimEnd();
        return protect(`<span class="texure-custom-latex texure-comment" contenteditable="false" data-texure-source="${escapeHtml(JSON.stringify(source))}"><textarea aria-label="LaTeX comment" spellcheck="false" rows="${text.split(/\r\n?|\n/).length}">${escapeHtml(text)}</textarea></span>`, false, source);
      }
      if (kind === 'math') {
        const delimiter = source.startsWith('$') && !source.startsWith('$$') ? '$' : source.slice(0, 2);
        const body = source.slice(delimiter.length, -delimiter.length);
        const tex = siunitxMathTex(body);
        if (siunitx === 'default' && tex !== null && tex !== body) return mathWidget(body, block, tex, delimiter, source);
        if (tex === body && delimiter !== '\\(') return source.replace(/\r\n?/g, '\n');
      } else if (siunitx === 'default' && !block) {
        const tex = siunitxCommandTex(source);
        if (tex) return mathWidget(source, false, tex, 'text');
      }
      if (block && source.startsWith('\\begin{tabular}')) {
        const table = /^\\begin\{tabular\}\{(l+)\}\n([\s\S]*)\n\\end\{tabular\}$/.exec(source.replace(/\r\n?/g, '\n'));
        const rows = table && parseSpreadsheet(table[1], table[2]);
        if (rows) return protect(spreadsheetHtml(rows), true, source);
      }
      const label = kind === 'math' ? 'Custom LaTeX equation' : block ? 'Custom LaTeX environment' : 'Custom LaTeX command';
      return customWidget(source, label);
    }, {
      includeMath: Boolean(siunitx),
      comments: true,
      renderColumns: (inner, count, source) => {
        const body = convertLatexSegments(inner, protectedBlocks, reserved, siunitx, true).map(seg => seg.html).join('');
        return protect(`<div class="texure-columns" style="column-count: ${count}">${body || '<p><br></p>'}</div>`, true, source);
      },
    });
  }

  const MAX_INDENT_PX = 2000;
  const MAX_INDENT_EM = 100;
  const latexLengthToCssLength = (raw) => {
    const fmt = (num) => {
      const s = String(Math.round(num * 1000) / 1000);
      return s.includes('.') ? s.replace(/0+$/, '').replace(/\.$/, '') : s;
    };
    const s = String(raw).trim();
    const m = s.match(/^(-?(?:\d+|\d*\.\d+))\s*(pt|px|em|ex|cm|mm|in)\s*$/i);
    if (!m) return null;
    const num = Number(m[1]);
    if (!Number.isFinite(num)) return null;
    const unit = m[2].toLowerCase();
    // Inches stay as they are written. The editor's sanitizer does not keep the other absolute units (TeX: 72.27pt = 1in).
    if (PX_PER_UNIT[unit]) {
      const px = num * PX_PER_UNIT[unit];
      return Math.abs(px) <= MAX_INDENT_PX ? (unit === 'in' ? `${fmt(num)}in` : `${fmt(px)}px`) : null;
    }
    return Math.abs(num) <= MAX_INDENT_EM ? `${fmt(num)}${unit}` : null;
  };

  // Images: store local images in the document as `texure-image:<id>` placeholders.

  // PROTECT BLOCKS
  const renderParagraphGroup = ({ lengths, relative, heading, leavevmode }, inner, source, env) => {
    const outer = enclosing;
    const alignEnv = env || outer.env;
    // Exact, non-editable source for whatever the page cannot show.
    const keepSource = () => {
      const tex = source.replace(/__PROTECTED_BLOCK_(\d+)__/g, (token, id) => protectedBlocks[id]?.source ?? token);
      const latexCmd = escapeHtml(tex);
      return protectBlock(`<div class="my-2 bg-slate-200/40 border border-dashed border-slate-400 rounded-sm w-full whitespace-pre-wrap font-mono text-xs" contenteditable="false" data-texure-latex="${latexCmd}" title="${latexCmd}">${escapeHtml(tex)}</div>`);
    };
    const shown = {};
    const totals = { env: alignEnv };
    for (const side of ['left', 'right']) {
      const base = outer[side];
      totals[side] = base;
      const len = lengths[side];
      if (!len) continue;
      const own = toIndentMeasure(len);
      // TeX sets an absolute length while CSS margins add up, so a nested one shows its distance from the parent.
      const nested = !relative[side] && base?.value !== 0;
      const delta = nested && base ? addMeasure(own, { unit: base.unit, value: -base.value }) : null;
      const cssLen = nested
        ? (delta ? latexLengthToCssLength(`${Math.round(delta.value * 1000) / 1000}${delta.unit || 'px'}`) : null)
        : latexLengthToCssLength(len);
      // A length the editor cannot show (\parindent, glue, \dimexpr), a nested absolute indent whose distance from
      // its parent mixes units, or an absolute one that cancels the alignment glue.
      if (!cssLen || (!relative[side] && GLUE_ENVS[side].includes(alignEnv))) return keepSource();
      shown[side] = cssLen;
      totals[side] = relative[side] ? addMeasure(base, own) : own;
    }
    for (const field of ['firstLine', 'before', 'after']) {
      if (!lengths[field]) continue;
      if (!latexLengthToCssLength(lengths[field])) return keepSource();
      shown[field] = lengths[field];
    }
    enclosing = totals;
    let segments;
    try {
      segments = convertLatexSegments(inner, protectedBlocks, reserved, siunitx, true);
    } finally {
      enclosing = outer;
    }
    const css = escapeHtml(paragraphCss(shown));
    const only = segments.length === 1 ? segments[0].kind : '';
    const isHeading = /^h[1-4]$/.test(only);
    if (heading && (!isHeading || leavevmode !== (only === 'h4'))) return keepSource();
    // TeX repeats \parskip for every paragraph in the group.
    if (!heading && (lengths.firstLine || lengths.before) && only !== 'run') return keepSource();
    const block = (body, tag = 'div') => {
      const token = protectBlock(`<${tag} style="${css}">${body}</${tag}>`);
      protectedBlocks[protectedBlocks.length - 1].paragraph = { css, body };
      return token;
    };
    // A formatted paragraph stays a <p> so it keeps the editor's paragraph styling (justification) after a rebuild.
    if (only === 'run') return block(segments[0].inner, 'p');
    // A single heading, quote or paragraph carries the style itself so Tab edits the same element.
    const legacy = heading === undefined;
    if (isHeading ? heading || legacy || relative.left || relative.right : legacy && (only === 'p' || only === 'blockquote')) {
      return protectBlock(addInlineStyle(segments[0].html, css));
    }
    return block(segments.map((seg) => seg.html).join(''));
  };
  content = replaceParagraphGroups(content, (id) => protectedBlocks[id]?.opened, renderParagraphGroup);
  content = content
    .replace(CODE_ENVIRONMENT_RE, (source, environment, body) => {
      let language = 'text';
      let options = [];
      let code = body;
      if (environment === 'lstlisting') {
        ({ language, options, code } = parseListing(body));
      } else if (environment === 'minted') {
        const header = body.match(/^(?:\[[^\]]*\])?\{([^}]*)\}/);
        if (!header) return source;
        language = header[1];
        code = body.slice(header[0].length);
      }
      return protectBlock(buildCodeBlockHtml(language, code.replace(/^\n/, '').replace(/\n$/, ''), options));
    })
    // Inline minted (delimiter form): \mintinline{lang}|code|
    .replace(/\\mintinline(?:\[[^\]]*\])?\{([^}]*)\}([^\s{])([\s\S]*?)\2/g, (_, lang, delim, c) => {
      const safeLang = escapeHtml(String(lang || '').trim());
      return protect(`<code class="texure-inline-code" data-texure-code-lang="${safeLang}">${escapeHtml(c)}</code>`);
    })
    // Inline minted (brace form): \mintinline{lang}{code} (best-effort)
    .replace(/\\mintinline(?:\[[^\]]*\])?\{([^}]*)\}\{([\s\S]*?)\}/g, (_, lang, c) => {
      const safeLang = escapeHtml(String(lang || '').trim());
      return protect(`<code class="texure-inline-code" data-texure-code-lang="${safeLang}">${escapeHtml(c)}</code>`);
    })
    // Checkbox task lists: protect before inline-math handling so the `$\\square$` marker isn't converted into a math placeholder.
    .replace(/\\begin\{itemize\}(\s*\\item\[\$\\square\$\][\s\S]*?)\\end\{itemize\}/g, (_, i) => (
      `\\begin{itemize}${i.replace(CHECKBOX_SCOPE_RE, (m) => (m === CHECKBOX_MARKER ? `\\item ${checkboxToken()}` : m))}\\end{itemize}`
    ))
    .replace(/\\\[([\s\S]*?)\\\]/g, (_, m) => {
      return mathWidget(m, true);
    })
    .replace(/\$\$([\s\S]*?)\$\$/g, (_, m) => {
      return mathWidget(m, true);
    })
    .replace(/(?<!\\)\$([^$]+?)\$/g, (_, m) => {
      return mathWidget(m, false);
    })
    // Manual spacing / pagination
    .replace(/\\hspace\*?\{([^{}]*)\}/g, (source, len) => {
      const cssLen = toSafeCssLength(len.trim());
      const style = cssLen ? ` style="width: ${escapeHtml(cssLen)}"` : '';
      const latexCmd = escapeHtml(source);
      return protect(`<span class="inline-block align-baseline bg-slate-200/70 border border-dashed border-slate-400 rounded-sm" contenteditable="false" data-texure-latex="${latexCmd}" title="${latexCmd}"${style}>&nbsp;</span>`);
    })
    .replace(/\\vspace\*?\{([^{}]*)\}/g, (source, len) => {
      const cssLen = toSafeCssLength(len.trim());
      const style = cssLen ? ` style="height: ${escapeHtml(cssLen)}"` : '';
      const latexCmd = escapeHtml(source);
      return protectBlock(`<div class="my-2 bg-slate-200/40 border border-dashed border-slate-400 rounded-sm w-full" contenteditable="false" data-texure-latex="${latexCmd}" title="${latexCmd}"${style}></div>`);
    })
    .replace(/\\(?:new|clear)page\b/g, (command) => protectBlock(`<div class="my-6 border-t border-dashed border-slate-400 text-[10px] text-slate-500 text-center" contenteditable="false" data-texure-latex="${command}" title="${command}">${command}</div>`));

  // Plain \texttt{} is the inline-code widget; texttt wrapping other commands stays a monospace span below.
  content = replaceBraced(content, /\\texttt(?![A-Za-z@])\s*/, (body) => {
    if (!PLAIN_TEXTTT_RE.test(body) || /__PROTECTED_BLOCK_\d+__/.test(body)) return `\\texttt{${body}}`;
    const txt = unescapeLatex(body);
    if (!txt.replace(/[\u200B\uFEFF]/g, '').trim()) return '';
    return protect(`<code class="texure-inline-code">${escapeHtml(txt)}</code>`);
  });

  // Source text must never become markup; only converters below emit tags.
  content = escapeHtmlText(content);

  // FORMATTING
  const replaceFontsizeGroups = (input) => {
    const s = String(input || '');
    const out = [];
    const n = s.length;
    let i = 0;
    while (i < n) {
      const start = s.indexOf('{\\fontsize{', i);
      if (start === -1) {
        out.push(s.slice(i));
        break;
      }
      out.push(s.slice(i, start));
      let j = start + 1; // after "{"
      // Parse "\fontsize{...}{...}\selectfont"
      if (!s.startsWith('\\fontsize{', j)) {
        out.push(s.slice(start, start + 1));
        i = start + 1;
        continue;
      }
      j += '\\fontsize{'.length;
      const sizeEnd = s.indexOf('}', j);
      if (sizeEnd === -1) {
        out.push(s.slice(start));
        break;
      }
      const sizeRaw = s.slice(j, sizeEnd).trim();
      j = sizeEnd + 1;
      if (s[j] !== '{') {
        out.push(s.slice(start, start + 1));
        i = start + 1;
        continue;
      }
      j += 1;
      const baselineEnd = s.indexOf('}', j);
      if (baselineEnd === -1) {
        out.push(s.slice(start));
        break;
      }
      j = baselineEnd + 1;
      if (!s.startsWith('\\selectfont', j)) {
        out.push(s.slice(start, start + 1));
        i = start + 1;
        continue;
      }
      j += '\\selectfont'.length;
      // Optional whitespace after \selectfont
      while (j < n && /\s/.test(s[j])) j += 1;

      // Find matching "}" for the opening "{...".
      let depth = 1;
      let k = j;
      while (k < n) {
        const ch = s[k];
        if (ch === '\\') k += 1;
        else if (ch === '{') depth += 1;
        else if (ch === '}') {
          depth -= 1;
          if (depth === 0) break;
        }
        k += 1;
      }
      if (k >= n) {
        out.push(s.slice(start));
        break;
      }

      const body = s.slice(j, k);
      const m = sizeRaw.match(/^([0-9]*\.?[0-9]+)\s*(pt)?$/i);
      if (!m) {
        out.push(s.slice(start, k + 1));
        i = k + 1;
        continue;
      }
      const sizePt = m[1];
      out.push(`<span style="font-size: ${escapeHtml(sizePt)}pt">${replaceFontsizeGroups(body)}</span>`);
      i = k + 1;
    }
    return out.join('');
  };

  // A visual list item stores its paragraph formatting as a group inside the item.
  // Only an item whose whole body is that group gets the styles, so Shift+Tab reverses the same adjustment.
  const renderLi = (raw) => {
    const t = raw.trim();
    const lead = t.match(/^__PROTECTED_BLOCK_(\d+)__/);
    const check = lead && checkboxIds.has(Number(lead[1])) ? lead[0] : '';
    let body = t.slice(check.length).trim();
    const styles = [];
    // Promote only a single environment covering the whole item. Adjacent aligned
    // paragraphs still need their own independent blocks.
    const env = body.match(/^\\begin\{(\w+)\}([\s\S]*?)\\end\{\1\}$/);
    if (env && ALIGN_BY_ENV.has(env[1]) && !env[2].includes('\\end{' + env[1] + '}')) {
      styles.push('text-align: ' + ALIGN_BY_ENV.get(env[1]));
      body = env[2].trim();
    }
    const paragraph = protectedBlocks[placeholderId(body)]?.paragraph;
    if (paragraph) {
      styles.push(paragraph.css);
      body = protect(paragraph.body);
    }
    // Space around a formatted paragraph would come back as a line of its own.
    body = body.replace(/\s*__PROTECTED_BLOCK_(\d+)__\s*/g, (all, id) => (protectedBlocks[id]?.paragraph ? all.trim() : all));
    const style = styles.length ? ' style="' + styles.join('; ') + '"' : '';
    return { check, html: `<li${style}>${check ? `${check} ` : ''}${body}</li>` };
  };
  const renderList = (tag, inner) => {
    const parts = splitListItems(inner);
    // Comments and settings before the first \item must not become a bullet of their own.
    if (parts.length > 1 && /^(?:\s*__PROTECTED_BLOCK_\d+__)+\s*$/.test(parts[0])) {
      const [lead, first] = parts;
      parts.splice(0, 2, first.trimEnd() + ' ' + lead.trim());
    }
    const items = parts.filter((t) => t.trim()).map(renderLi);
    const style = tag === 'ul' && items[0]?.check ? ' style="list-style-type: none;"' : '';
    return `<${tag}${style}>${items.map((item) => item.html).join('')}</${tag}>`;
  };

  content = replaceFontsizeGroups(content);
  for (const [cmd, open, close] of [
    ['section', '<h1>', '</h1>'],
    ['subsection', '<h2>', '</h2>'],
    ['subsubsection', '<h3>', '</h3>'],
    ['paragraph', '<h4>', '</h4>'],
    ['textbf', '<b>', '</b>'],
    ['textit', '<i>', '</i>'],
    ['underline', '<u>', '</u>'],
    ['texttt', '<span style="font-family: monospace">', '</span>'],
    ['textsf', '<span style="font-family: sans-serif">', '</span>'],
    ['textrm', '<span style="font-family: serif">', '</span>'],
    ['textmd', '<span style="font-weight: normal">', '</span>'],
    ['textup', '<span style="font-style: normal">', '</span>'],
  ]) {
    content = replaceBraced(content, new RegExp(`\\\\${cmd}(?![A-Za-z@])\\s*`), (body) => `${open}${body}${close}`);
  }
  content = replaceBraced(content, /\\textcolor\[HTML\]\{([0-9a-fA-F]{6})\}/, (body, m) => `<span style="color: #${m[1]}">${body}</span>`);
  content = replaceBraced(content, /\\colorbox\[HTML\]\{([0-9a-fA-F]{6})\}/, (body, m) => `<span style="background-color: #${m[1]}">${body}</span>`);
  content = replaceBraced(content, /\\textcolor\{([a-zA-Z]+|#[0-9a-fA-F]{6})\}/, (body, m) => `<span style="color: ${m[1]}">${body}</span>`);
  content = replaceBraced(content, /\\colorbox\{([a-zA-Z]+|#[0-9a-fA-F]{6})\}/, (body, m) => `<span style="background-color: ${m[1]}">${body}</span>`);
  content = replaceBraced(content, /\\href\{([^{}]*)\}/, (body, m) =>
    `<a href="${m[1]}"${isSafeHref(m[1]) ? '' : ` data-texure-href="${m[1].replace(/"/g, '&quot;')}"`}>${body}</a>`);
  content = content
    // Roughly match default LaTeX font sizes (article 10pt)
    .replace(/\\tiny\s+([\s\S]*?)(?=\\|\n|$)/g, '<span style="font-size: 5pt">$1</span>')
    .replace(/\\scriptsize\s+([\s\S]*?)(?=\\|\n|$)/g, '<span style="font-size: 7pt">$1</span>')
    .replace(/\\footnotesize\s+([\s\S]*?)(?=\\|\n|$)/g, '<span style="font-size: 8pt">$1</span>')
    .replace(/\\small\s+([\s\S]*?)(?=\\|\n|$)/g, '<span style="font-size: 9pt">$1</span>')
    .replace(/\\normalsize\s+([\s\S]*?)(?=\\|\n|$)/g, '<span style="font-size: 10pt">$1</span>')
    .replace(/\\large\s+([\s\S]*?)(?=\\|\n|$)/g, '<span style="font-size: 12pt">$1</span>')
    .replace(/\\Large\s+([\s\S]*?)(?=\\|\n|$)/g, '<span style="font-size: 14.4pt">$1</span>')
    .replace(/\\LARGE\s+([\s\S]*?)(?=\\|\n|$)/g, '<span style="font-size: 17.28pt">$1</span>')
    .replace(/\\huge\s+([\s\S]*?)(?=\\|\n|$)/g, '<span style="font-size: 20.74pt">$1</span>')
    .replace(/\\Huge\s+([\s\S]*?)(?=\\|\n|$)/g, '<span style="font-size: 24.88pt">$1</span>')
    .replace(/\\begin\{quote\}([\s\S]*?)\\end\{quote\}/g, (_, inner) => `<blockquote>${inner.trim()}</blockquote>`)
    .replace(/\\begin\{quotation\}([\s\S]*?)\\end\{quotation\}/g, (_, inner) => `<blockquote>${inner.trim()}</blockquote>`)
    .replace(/\\includegraphics\s*\[((?:[^\]]|\](?!\s*\{))*)\]\s*\{([\s\S]*?)\}/g, (_, optsText, src) => {
      const opts = String(optsText || '');
      const parsed = (() => {
        const out = {};
        for (const part of opts.split(',')) {
          const [k, ...rest] = part.split('=');
          const key = (k || '').trim().toLowerCase();
          const val = rest.join('=').trim();
          if (!key) continue;
          out[key] = val;
        }
        return out;
      })();

      let widthFrac = null;
      const w = String(parsed.width || '').trim();
      if (w) {
        const m = w.match(/^(\d+(?:\.\d+)?)?\s*\\linewidth$/);
        if (m) widthFrac = m[1] ? Number(m[1]) : 1;
      }

      const angleDeg = parsed.angle ? Number(parsed.angle) : null;
      const raw = String(src || '').trim();
      // The image controls store a fraction of the line width and an angle. Keep any other options as they were written.
      const controlled = Object.keys(parsed).every((key) => (key === 'width' ? widthFrac != null : key === 'angle' && Number.isFinite(angleDeg)));
      const written = `data-texure-img-options="${opts.replace(/"/g, '&quot;').replace(/\n/g, '&#10;')}"`;
      return imageHtml(raw, controlled ? [
        widthFrac != null && Number.isFinite(widthFrac) ? `data-texure-img-width="${String(widthFrac)}"` : '',
        angleDeg != null && Number.isFinite(angleDeg) ? `data-texure-img-angle="${String(angleDeg)}"` : '',
        opts === imageOptions(widthFrac, angleDeg) ? '' : written,
      ].filter(Boolean).join(' ') : written);
    })
    .replace(/\\includegraphics\s*\{([\s\S]*?)\}/g, (_, src) => {
      const raw = String(src || '').trim();
      return imageHtml(raw, raw.startsWith(TEXURE_IMAGE_PREFIX) ? 'data-texure-img-width="1"' : 'data-texure-img-options=""');
    });
  // Innermost lists first, so a nested list is already HTML inside its parent item.
  const innermostList = /\\begin\{(itemize|enumerate)\}((?:(?!\\begin\{(?:itemize|enumerate)\})[\s\S])*?)\\end\{\1\}/g;
  let prevList;
  do {
    prevList = content;
    content = content.replace(innermostList, (_, env, i) => renderList(env === 'itemize' ? 'ul' : 'ol', i));
  } while (content !== prevList);

  // Alignment styles the paragraphs themselves: the editor's `p { text-align: justify }` would override a wrapper.
  const isBlockPlaceholder = (i) => !!protectedBlocks[i]?.block;
  const renderAligned = (inner, align) => {
    const css = `text-align: ${align}`;
    return splitParagraphSegments(inner, isBlockPlaceholder).map((seg) => {
      if (seg.kind === 'run') return `<p style="${css}">${seg.html}</p>`;
      if (seg.kind === 'block') {
        // An indented paragraph or heading must carry the alignment itself: the editor's paragraph style overrides a wrapper.
        const block = protectedBlocks[placeholderId(seg.html)];
        if (!block || !/^<(?:p|h[1-4]|blockquote)[\s>]/.test(block.html)) return `<div style="${css}">${seg.html}</div>`;
        if (!HAS_TEXT_ALIGN_RE.test(block.html)) block.html = addInlineStyle(block.html, css);
        return seg.html;
      }
      // A nested environment already aligned this element; the inner alignment wins.
      if (HAS_TEXT_ALIGN_RE.test(seg.html)) return seg.html;
      return addInlineStyle(seg.html, css);
    }).join('');
  };
  content = replaceBraced(content, /\\justify(?![A-Za-z@])/, (body) => renderAligned(body, 'justify'));
  const envAlt = ALIGN_ENVS.map(([env]) => env).join('|');
  const innermost = new RegExp(`\\\\begin\\{(${envAlt})\\}((?:(?!\\\\begin\\{(?:${envAlt})\\})[\\s\\S])*?)\\\\end\\{\\1\\}`, 'g');
  let prev;
  do {
    prev = content;
    content = content.replace(innermost, (_, env, inner) => renderAligned(inner, ALIGN_BY_ENV.get(env)));
  } while (content !== prev);

  const finish = (html) => unescapeLatex(
    html
      .replace(/\\\\/g, '<br/>')
      // Do NOT convert plain newlines to <br/>; keep them as spacing only
      .replace(/\n/g, ' ')
  ).replace(/__PROTECTED_BLOCK_(\d+)__/g, (token, i) => protectedBlocks[i]?.html ?? token);

  return splitParagraphSegments(content, isBlockPlaceholder).map((seg) => {
    const html = finish(seg.html);
    let unclosed = 0;
    for (const [tag, closing, name] of seg.html.matchAll(/<(\/?)([a-zA-Z][a-zA-Z0-9]*)\b[^>]*>/g)) {
      if (closing) unclosed -= 1;
      else if (!tag.endsWith('/>') && !VOID_TAGS.has(name)) unclosed += 1;
    }
    return { kind: seg.kind, inner: html, html: seg.kind === 'run' ? `<p>${html}</p>` : html, unclosed };
  });
};

export const splitLatexDocument = (source) => {
  const boundaries = Array.from(source.matchAll(/\\(begin|end)\{document\}/g));
  // A literal LaTeX example can itself contain an entire document.
  const spans = findCodeSpans(source);
  // Macro definitions, verbatim examples or comments can quote a document boundary.
  const custom = boundaries.length ? [...customLatexRanges(source)] : [];
  const structural = (m) => !codeSpanAt(spans, m.index) && !codeSpanAt(custom, m.index);
  const begin = boundaries.find((m) => m[1] === 'begin' && structural(m));
  const bodyStart = begin ? begin.index + begin[0].length : 0;
  const end = boundaries.find((m) => m[1] === 'end' && m.index >= bodyStart && structural(m));
  return {
    preamble: source.slice(0, bodyStart),
    body: source.slice(bodyStart, end?.index),
    end: end ? source.slice(end.index) : '',
  };
};

export const replaceDocumentBody = (source, body, managePreamble = (preamble) => preamble) => {
  const { preamble, end } = splitLatexDocument(source);
  return `${managePreamble(preamble || '\\documentclass{article}\n\\begin{document}')}\n\n${body}\n\n${end || '\\end{document}'}`;
};

// The HTML of each block of the page, in order. Every block is complete markup of its own: a paragraph that leaves an
// element open for the next one, as crossed groups and environments do, stays in one block with it.
const convertDocument = (latex, siunitx) => {
  if (!latex) return [];
  const source = String(latex);
  const { preamble, body } = splitLatexDocument(source);
  // Text matching our placeholder spelling must never refer to another fragment in the document.
  const reserved = new Set(Array.from(body.matchAll(/__PROTECTED_BLOCK_(\d+)__/g), (m) => Number(m[1])));
  const settings = /\\(?:tikzset|tikzstyle|pgfkeys|pgfset[a-zA-Z]*)\b/;
  const configured = source.includes('tikzpicture') && settings.test(source) && [preamble, body].some(part =>
    [...customLatexRanges(part)].some(([start, end]) => part.slice(start, end).search(settings) === 0));
  return convertLatexSegments(body, [], reserved, siunitx ?? siunitxPreviewMode(preamble, body), false, !configured).reduce((blocks, { html, unclosed }) => {
    if (blocks.open) blocks.html[blocks.html.length - 1] += html;
    else blocks.html.push(html);
    blocks.open += unclosed;
    return blocks;
  }, { html: [], open: 0 }).html;
};

const latexToHtml = (latex, siunitx) => convertDocument(latex, siunitx).join('');
// The same HTML for the page, which is drawn block by block and again after each change.
const latexToBlocks = (latex) => {
  equations = new Map();
  try {
    return convertDocument(latex);
  } finally {
    lastEquations = equations;
    equations = null;
  }
};

const htmlToLatex = (html) => {
  if (!html) return "";
  // Reparsing a live contenteditable as HTML moves a browser-created list out
  // of its styled paragraph and discards unsaved form control values.
  let tempDiv = html;
  if (typeof html === 'string') {
    // A detached div would request the images in it. A template does not.
    const template = document.createElement('template');
    template.innerHTML = html;
    tempDiv = template.content;
  }

  const stripZeroWidth = (text) => String(text || '').replace(/[\u200B\uFEFF]/g, '');

  const normalizeTexureLatex = (cmd) => {
    const s = String(cmd);
    // Historical bug: some placeholders stored commands like `\\newpage` (double slash).
    // Normalize the common texure placeholders back to a single leading backslash.
    if (/^\\\\(hspace|vspace|newpage)\b/.test(s)) return s.slice(1);
    return s;
  };

  const getStyle = (node, prop) => node.style[prop];

  const rgbToHex = (color) => {
    if (!color) return null;
    const c = color.trim();
    const lc = c.toLowerCase();
    if (lc === 'transparent' || lc === 'inherit' || lc === 'initial' || lc === 'unset') return null;
    if (/^var\s*\(/i.test(c)) return null;
    if (/^[a-z]+$/i.test(c)) return c;

    const rgb = c.match(/^rgba?\(\s*(\d+)\s*,\s*(\d+)\s*,\s*(\d+)(?:\s*,\s*([0-9.]+)\s*)?\)$/i);
    if (!rgb) return null;
    const alpha = rgb[4] != null ? Number(rgb[4]) : 1;
    if (!Number.isFinite(alpha) || alpha <= 0) return null;
    const toHex = (n) => Math.max(0, Math.min(255, Number(n) || 0)).toString(16).padStart(2, '0');
    return `#${toHex(rgb[1])}${toHex(rgb[2])}${toHex(rgb[3])}`;
  };

  const toXcolorSpec = (raw) => {
    const c = String(raw || '').trim();
    if (!c) return null;
    if (c.startsWith('#') && /^[0-9a-fA-F]{6}$/.test(c.slice(1))) {
      return { model: 'HTML', value: c.slice(1).toUpperCase() };
    }
    if (/^[a-zA-Z]+$/.test(c)) return { model: null, value: c };
    return null;
  };

  const xcolorWrap = (cmd, spec) => {
    if (!spec) return null;
    if (spec.model) return `\\${cmd}[${spec.model}]{${spec.value}}{`;
    return `\\${cmd}{${spec.value}}{`;
  };

  const parseCssFontSizeToPt = (raw) => {
    const s = String(raw || '').trim();
    if (!s) return null;
    const m = s.match(/^([0-9]*\.?[0-9]+)\s*(px|pt)?$/i);
    if (!m) return null;
    const val = Number(m[1]);
    if (!Number.isFinite(val)) return null;
    const unit = (m[2] || 'px').toLowerCase();
    // CSS px -> pt at 96dpi: 1px = 0.75pt
    const pt = unit === 'pt' ? val : val * 0.75;
    if (!Number.isFinite(pt) || pt <= 0) return null;
    return pt;
  };

  const formatPt = (n) => {
    const x = Math.round((Number(n) + Number.EPSILON) * 1000) / 1000;
    return x.toFixed(3).replace(/\.?0+$/, '');
  };

  const isNotionInlineCodeStyle = (node) => {
    if (!node || !node.style) return false;
    const bgHex = rgbToHex(getStyle(node, 'backgroundColor'));
    const cHex = rgbToHex(getStyle(node, 'color'));
    if (bgHex === '#878378' && (!cHex || cHex === '#eb5757')) return true;
    if (cHex === '#eb5757' && (!bgHex || bgHex === '#878378')) return true;
    return false;
  };

  // Keep literal newlines through the surrounding document's blank-line collapse.
  let mathNewline = '\n';
  let mathNewlines = 0;
  let literalEdge = '';
  let commentEnd = '';
  let hasCustom = false;
  // Display math and raw source blocks keep their exact line breaks through the blank-line collapse below.
  const shieldNewlines = (text) => text.replace(/\n/g, () => {
    mathNewlines += 1;
    return mathNewline;
  });
  const insideIndentOrAlignment = (node, side) => {
    for (let el = node.parentElement; el && el !== tempDiv; el = el.parentElement) {
      if (ENV_BY_ALIGN.has(el.style.textAlign)) return true;
      if (side === 'left' && cssLengthToTex(el.style.marginLeft || el.style.paddingLeft)) return true;
      if (side === 'right' && paragraphTexLengths(el).right) return true;
    }
    return false;
  };
  const followsHeading = (node) => {
    const walker = document.createTreeWalker(tempDiv, NodeFilter.SHOW_TEXT);
    walker.currentNode = node;
    for (let text; (text = walker.previousNode());) {
      if (stripZeroWidth(text.data).trim() && !text.parentElement.closest('textarea, [contenteditable="false"]')) return !!text.parentElement.closest('h1, h2, h3, h4');
    }
    return false;
  };
  const BLOCKS = 'p, div, ul, ol, li, h1, h2, h3, h4, blockquote, pre, table';
  const isBlockNode = (node) => node.nodeType === 1 && (node.matches(BLOCKS) || !!node.querySelector(BLOCKS));
  // \textcolor, \colorbox and the font commands cannot hold the \par of a group.
  const isTextCommand = (el) => !!(el.style.color || el.style.backgroundColor || el.style.fontFamily);
  // What the group around this element sets, or null. `parts` holds the LaTeX of each child node.
  const paragraphLengths = (node, parts) => {
    if (!node.getAttribute('style') || !/^(?:P|DIV|LI|H[1-4]|BLOCKQUOTE)$/.test(node.tagName)) return null;
    for (let el = node.parentElement; el && el !== tempDiv; el = el.parentElement) if (isTextCommand(el)) return null;
    const { firstLine, before, ...lengths } = paragraphTexLengths(node);
    const firstBlock = firstLine || before ? Array.from(node.childNodes).findIndex(isBlockNode) : -1;
    if (firstBlock < 0) Object.assign(lengths, { firstLine, before });
    else if (!isTextCommand(node)) {
      // These belong to the first line only, so text above a list or an equation gets a group of its own.
      const text = parts.splice(0, firstBlock).join('').trim();
      parts.unshift(text && `\n\n${writeParagraphGroup(text, 'p', { firstLine, before })}\n\n`);
    }
    return Object.values(lengths).some(Boolean) && parts.join('').trim() ? lengths : null;
  };
  const INLINE_FONT_BLOCKERS = 'ul, ol, table, pre, blockquote, h1, h2, h3, h4, .math-block, .texure-codeblock';
  const isBoldWeight = (w) => w === 'bold' || w === 'bolder' || Number(w) >= 600;
  const isItalicStyle = (st) => st === 'italic' || /^oblique\b/.test(st || '');
  const inheritsFont = (start, kind) => {
    for (let el = start; el && el !== tempDiv; el = el.parentElement) {
      // An element's own style overrides what its tag implies.
      const tag = el.tagName.toLowerCase();
      if (kind === 'bold') {
        const w = getStyle(el, 'fontWeight');
        if (w) return isBoldWeight(w);
        if (/^(?:b|strong|h[1-4])$/.test(tag)) return true;
      } else {
        const st = getStyle(el, 'fontStyle');
        if (st) return isItalicStyle(st);
        if (tag === 'i' || tag === 'em') return true;
      }
    }
    return false;
  };

  const traverse = (node, inCode = false) => {
    if (node.nodeType === 3) {
      const text = stripZeroWidth(node.textContent);
      return escapeLatex(inCode ? text : text.replace(/\s+/g, ' '));
    }

    if (node.nodeType === 1) {
      if (node.matches(REMOTE_IMAGE)) {
        const image = storedImage(node);
        return image ? traverse(image) : '';
      }
      if (node.classList.contains('texure-tikz')) {
        try {
          const raw = JSON.parse(node.getAttribute('data-texure-source'));
          if (typeof raw === 'string') {
            hasCustom = true;
            return literalEdge + shieldNewlines(raw) + literalEdge;
          }
        } catch { /* A pasted fragment may have no stored source. */ }
      }
      if (node.classList.contains('texure-custom-latex')) {
        const textarea = node.querySelector('textarea');
        if (textarea) {
          // HTML form controls normalize CRLF. Keep the original bytes until the user edits this field.
          let source = textarea.value;
          try {
            const stored = JSON.parse(node.getAttribute('data-texure-source'));
            if (typeof stored === 'string' && textarea.defaultValue === source) source = stored;
          } catch { /* Pasted markup may not carry an original value. */ }
          hasCustom = true;
          if (/^\s*%/.test(source)) return literalEdge + shieldNewlines(source.replace(/\n$/, '')) + literalEdge + commentEnd;
          return literalEdge + shieldNewlines(source) + literalEdge;
        }
      }
      let texureLatex = node.getAttribute('data-texure-latex');
      if (texureLatex) {
        if (node.matches('input.texure-footnote[data-texure-source]')) {
          try {
            const original = JSON.parse(node.getAttribute('data-texure-source'));
            if (typeof original === 'string' && original.replace(/\r\n?/g, '\n') === texureLatex) texureLatex = original;
          } catch { /* The current note in pasted markup is still usable. */ }
        }
        if (node.matches('input.texure-footnote') && node.closest('h1, h2, h3, h4') && !texureLatex.startsWith('\\protect')) texureLatex = `\\protect${texureLatex}`;
        const cmd = shieldNewlines(normalizeTexureLatex(texureLatex));
        const tag = node.tagName.toLowerCase();
        if (tag === 'div' || tag === 'p' || tag === 'pre') return `\n${cmd}\n`;
        return cmd;
      }

      if (node.matches('table.texure-table') && node.rows.length && node.rows[0].cells.length) {
        const rows = Array.from(node.rows, row => Array.from(row.cells, cell => cell.querySelector('textarea')?.value ?? cell.textContent));
        return `\n${spreadsheetLatex(rows)}\n`;
      }

      if (node.classList.contains('texure-codeblock')) {
        const lang = (node.getAttribute('data-texure-code-lang') || 'text').trim();
        const encoded = node.getAttribute('data-texure-code');
        const textarea = node.querySelector('textarea');
        const code = encoded === null ? (textarea?.value ?? '') : decodeURIComponent(encoded);
        const opt = listingOptions(lang, node.getAttribute('data-texure-code-options') || '');
        return `\n\\begin{lstlisting}${opt}${shieldNewlines(`\n${code}\n`)}\\end{lstlisting}\n`;
      }

      const delimiter = node.getAttribute('data-texure-math-delimiter');
      if (['text', '$', '$$', '\\(', '\\['].includes(delimiter)) {
        // The live math editor updates data-latex on input; an untouched field normalizes CRLF.
        const body = shieldNewlines(decodeURIComponent(node.dataset.latex || ''));
        if (delimiter === 'text') return body;
        const close = delimiter === '\\(' ? '\\)' : delimiter === '\\[' ? '\\]' : delimiter;
        return delimiter + body + close;
      }
      if (node.classList.contains('math-block')) {
        const input = node.querySelector('textarea');
        const latex = input ? input.value : decodeURIComponent(node.getAttribute('data-latex') || "");
        const body = shieldNewlines(latex.replace(/^\r?\n/, '').replace(/\r?\n$/, ''));
        return `\n\\[\n${body}\n\\]\n`;
      }
      if (node.classList.contains('math-inline')) {
        const input = node.querySelector('input');
        const latex = input ? input.value : decodeURIComponent(node.getAttribute('data-latex') || "");
        return `$${latex}$`;
      }

      const tagName = node.tagName.toLowerCase();
      if (tagName === 'pre') {
        const codeEl = node.querySelector('code');
        const lang = (codeEl?.getAttribute?.('data-texure-code-lang') || node.getAttribute?.('data-texure-code-lang') || '').trim();
        const code = (codeEl ? codeEl.textContent : node.textContent) || '';
        const opt = listingOptions(lang);
        return `\n\\begin{lstlisting}${opt}${shieldNewlines(`\n${code}\n`)}\\end{lstlisting}\n`;
      }

      const inlineCode = tagName === 'code' || node.classList.contains('texure-inline-code') || isNotionInlineCodeStyle(node);
      if (inlineCode && !stripZeroWidth(node.textContent).trim()) return '';
      let childContent = Array.from(node.childNodes, (child) => traverse(child, inCode || inlineCode));
      const lengths = paragraphLengths(node, childContent);
      childContent = childContent.join('');
      if (
        tagName === 'span' &&
        !stripZeroWidth(node.textContent || '').trim() &&
        !String(childContent || '').replace(/\s+/g, '')
      ) return '';
      const color = inlineCode ? '' : getStyle(node, 'color');
      const bg = inlineCode ? '' : getStyle(node, 'backgroundColor');
      const align = getStyle(node, 'textAlign');
      const fontSize = getStyle(node, 'fontSize');
      const fontFamily = getStyle(node, 'fontFamily');
      const marginLeft = getStyle(node, 'marginLeft');
      const paddingLeft = getStyle(node, 'paddingLeft');

      let prefix = ''; let suffix = '';

      const cHex = rgbToHex(color);
      const bgHex = rgbToHex(bg);
      const cSpec = toXcolorSpec(cHex);
      const bgSpec = toXcolorSpec(bgHex);
      if (cSpec && !String(cSpec.value || '').toLowerCase().includes('black')) {
        const wrap = xcolorWrap('textcolor', cSpec);
        if (wrap) { prefix += wrap; suffix = `}${suffix}`; }
      }
      if (bgSpec) {
        const wrap = xcolorWrap('colorbox', bgSpec);
        if (wrap) { prefix += wrap; suffix = `}${suffix}`; }
      }
      const alignEnv = ENV_BY_ALIGN.get(align);
      const alignOpen = alignEnv ? `\n\\begin{${alignEnv}}\n` : '';
      const alignClose = alignEnv ? `\n\\end{${alignEnv}}\n` : '';
      prefix = alignOpen + prefix;
      suffix += alignClose;
      if (inlineCode) {
        prefix += '\\texttt{';
        suffix = '}' + suffix;
      } else if (fontFamily) {
        const f = String(fontFamily).toLowerCase();
        if (f.includes('mono')) { prefix += `\\texttt{`; suffix = `}${suffix}`; }
        else if (f.includes('sans')) { prefix += `\\textsf{`; suffix = `}${suffix}`; }
        else if (f.includes('serif')) { prefix += `\\textrm{`; suffix = `}${suffix}`; }
      }
      if (fontSize) {
        const isHeading = tagName === 'h1' || tagName === 'h2' || tagName === 'h3' || tagName === 'h4';
        if (!isHeading) {
          const pt = parseCssFontSizeToPt(fontSize);
          if (pt != null) {
            const size = formatPt(pt);
            const baseline = formatPt(pt * 1.2);
            // TeX would skip a space after \selectfont, so it goes before the group.
            const spaces = childContent.search(/[^ ]|$/);
            childContent = childContent.slice(spaces);
            prefix += `${' '.repeat(spaces)}{\\fontsize{${size}pt}{${baseline}pt}\\selectfont `;
            suffix = `}${suffix}`;
          }
        }
      }

      // Editing can move bold/italic into an inline style (e.g. `<u style="font-weight: bold">`).
      // A paragraph break cannot sit inside \textbf, so such content keeps its previous serialization.
      // Turning bold or italic off inside a bold or italic ancestor is an explicit reset: \textmd / \textup.
      const weight = getStyle(node, 'fontWeight');
      const slant = getStyle(node, 'fontStyle');
      // Block content (lists, code, display math, paragraph breaks) cannot sit inside \textbf and friends.
      // Checked only for styled nodes: the descendant query and ancestor walk are costly on deep unstyled trees.
      if ((weight || slant) && !/^(?:ul|ol|table)$/.test(tagName) && !node.querySelector(INLINE_FONT_BLOCKERS) && !/\n\s*\n/.test(childContent.trim())) {
        const boldContext = /^(?:b|strong|h[1-4])$/.test(tagName) || inheritsFont(node.parentElement, 'bold');
        if (isBoldWeight(weight) && !boldContext) childContent = `\\textbf{${childContent}}`;
        else if (weight && !isBoldWeight(weight) && boldContext) childContent = `\\textmd{${childContent}}`;
        const italicContext = /^(?:i|em)$/.test(tagName) || inheritsFont(node.parentElement, 'italic');
        if (isItalicStyle(slant) && !italicContext) childContent = `\\textit{${childContent}}`;
        else if (slant === 'normal' && italicContext) childContent = `\\textup{${childContent}}`;
      }

      const paragraph = (body, raw = marginLeft) => {
        const left = cssLengthToTex(raw);
        // An alignment environment resets \leftskip and \rightskip, so the group of an aligned paragraph goes inside it.
        const aligned = alignEnv && body.startsWith(alignOpen) && body.endsWith(alignClose);
        const inner = aligned ? body.slice(alignOpen.length, body.length - alignClose.length) : body;
        const inList = aligned || insideIndentOrAlignment(node) || !!node.parentElement?.closest('li, blockquote');
        const startsList = inList && /^h[1-4]$/.test(tagName) && (tagName === 'h4' || followsHeading(node));
        if (!lengths && !startsList) {
          if (!left) return body;
          const text = inner.replace(/^\n+|\n+$/g, '');
          if (aligned) return `${alignOpen}{\\advance\\leftskip by ${left}\\relax\n${text}\n\\par}${alignClose}`;
          // CSS margins add up and an alignment environment owns \leftskip, so inside either the indent must be relative.
          const op = insideIndentOrAlignment(node, 'left') ? `\\advance\\leftskip by ${left}` : `\\leftskip=${left}`;
          return `\n{${op}\\relax\n${text}\n\\par}\n`;
        }
        const relative = {
          left: aligned || insideIndentOrAlignment(node, 'left'),
          right: aligned || insideIndentOrAlignment(node, 'right'),
          inList, startsList,
        };
        const group = writeParagraphGroup(inner.trim(), tagName, { ...lengths, left }, relative);
        return aligned ? alignOpen + group + alignClose : `\n\n${group}\n\n`;
      };
      const CONTENT = `img, .math-inline, ${REMOTE_IMAGE}`;
      const hasContent = (n) => !!n && (n.nodeType === 1 ? (n.tagName.toLowerCase() !== 'br' && (!!stripZeroWidth(n.textContent).trim() || !!n.querySelector(CONTENT) || n.matches(CONTENT))) : n.nodeType === 3 && !!stripZeroWidth(n.textContent).trim());
      const contentBeside = (step) => {
        for (let n = node[step]; n; n = n[step]) if (hasContent(n)) return n;
        return null;
      };

      // A heading has lines of its own.
      const section = (command) => paragraph(prefix + (prefix.endsWith('\n') ? '' : '\n') + `\\${command}{${childContent}}` + (suffix.startsWith('\n') ? '' : '\n') + suffix);
      switch (tagName) {
        case 'h1': return section('section');
        case 'h2': return section('subsection');
        case 'h3': return section('subsubsection');
        case 'h4': return section('paragraph');
        case 'b': case 'strong': return prefix + `\\textbf{${childContent}}` + suffix;
        case 'i': case 'em': return prefix + `\\textit{${childContent}}` + suffix;
        case 'u': return prefix + `\\underline{${childContent}}` + suffix;
        // Backslashes and braces are percent-encoded so the parser can find the argument again;
        // `\%` and `\#` keep the URL intact when \href sits inside another command's argument.
        case 'a': {
          const url = String(node.getAttribute('href') || node.getAttribute('data-texure-href') || '').replace(/[\\{}]/g, encodeURIComponent).replace(/[%#]/g, '\\$&');
          return prefix + `\\href{${url}}{${childContent}}` + suffix;
        }
        case 'img': {
          const texureId = node.getAttribute('data-texure-image-id');
          const src = node.getAttribute('src') || '';
          const ref = texureId ? `texure-image:${texureId}` : node.getAttribute('data-texure-image-path') ?? src;
          const widthAttr = node.getAttribute('data-texure-img-width');
          const angleAttr = node.getAttribute('data-texure-img-angle');
          const written = node.getAttribute('data-texure-img-options');
          if (written !== null) return prefix + `\\includegraphics${written && `[${written}]`}{${ref}}` + suffix;
          const options = imageOptions(Number(widthAttr ?? NaN), Number(angleAttr ?? NaN));
          return prefix + `\\includegraphics[${options}]{${ref}}` + suffix;
        }
        case 'ul': return prefix + `\n\\begin{itemize}\n${childContent}\\end{itemize}\n` + suffix;
        case 'ol': return prefix + `\n\\begin{enumerate}\n${childContent}\\end{enumerate}\n` + suffix;
        case 'li': {
            // A checkbox inside a nested list belongs to that nested item.
            const isCheck = Array.from(node.querySelectorAll('input[type="checkbox"]')).some((box) => box.closest('li') === node);
            const contents = paragraph(prefix + childContent.trim() + suffix).trim();
            return `  \\item${isCheck ? '[$\\square$] ' : ' '}${contents}\n`;
        }
        case 'br': {
          // Only a break between content is an explicit line break; trailing/empty-line <br> is contentEditable filler.
          // After a block there is no line to end. The browser leaves such a <br> for a paragraph whose last link is deleted.
          const before = contentBeside('previousSibling');
          return before && !PARAGRAPH_BLOCK_TAGS.has(before.nodeName.toLowerCase()) && contentBeside('nextSibling') ? '\\\\' : '';
        }
        case 'blockquote': {
          const quote = (body) => `\n\\begin{quote}\n${body}\n\\end{quote}\n`;
          // The environment resets \leftskip and \rightskip, so its paragraph sets them inside.
          return quote(paragraph(prefix + childContent + suffix).trim());
        }
        case 'div':
          if (node.classList.contains('texure-columns') && isColumnCount(node.style.columnCount)) {
            return `\n\\begin{multicols}{${node.style.columnCount}}\n${prefix}${childContent.trim()}${suffix}\n\\end{multicols}\n`;
          }
          if (node.classList.contains('texure-column-break')) return '\n\\columnbreak\n';
          // Other editable divs use the same paragraph formatting as p.
        case 'p': {
          const indent = marginLeft || paddingLeft;
          // TeX skips spaces at either end of a paragraph, and a rebuilt page has none there.
          const text = childContent.trim();
          if (lengths || cssLengthToTex(indent)) return paragraph(prefix + text + suffix, indent);
          if (align === 'left' || align === 'center' || align === 'right' || align === 'justify') return prefix + text + suffix;
          return prefix + `\n\n${text}\n\n` + suffix;
        }
        default: return prefix + childContent + suffix;
      }
    }
    return "";
  };
  const serialize = () => {
    mathNewlines = 0;
    return Array.from(tempDiv.childNodes, (node) => traverse(node)).join('');
  };
  const collapse = (out) => out.replace(/\n{3,}/g, '\n\n');
  mathNewline = '\n';
  const raw = serialize();
  if (!mathNewlines && !hasCustom) return collapse(raw).trim();
  // Bounded by U+E001, a U+E000 run longer than any in the content cannot occur in or straddle it.
  let longest = 0;
  for (const run of raw.matchAll(/\uE000+/g)) longest = Math.max(longest, run[0].length);
  mathNewline = `\uE001${'\uE000'.repeat(longest + 1)}\uE001`;
  literalEdge = `\uE001${'\uE000'.repeat(longest + 1)}\uE003`;
  commentEnd = `\uE001${'\uE000'.repeat(longest + 1)}\uE004`;
  // Whatever follows a comment starts on the next line, or it would become part of the comment.
  return collapse(serialize()).trim().replaceAll(literalEdge, '')
    .replace(new RegExp(commentEnd + '$'), '').replace(new RegExp(commentEnd + '[ \\t]*\\n?', 'g'), '\n').replaceAll(mathNewline, '\n');
};

// Parse LaTeX log to a short human-friendly summary
const summarizeLatexLog = (log) => {
  if (!log) return '';
  const lines = log.split(/\r?\n/);
  const bangIdx = lines.findIndex(l => l.trim().startsWith('!'));
  if (bangIdx !== -1) {
    const err = lines[bangIdx].replace(/^!\s*/, '');
    const ctx = lines[bangIdx + 1] || '';
    const lnMatch = ctx.match(/l\.(\d+)/);
    const ln = lnMatch ? ` at line ${lnMatch[1]}` : '';
    return `${err}${ln}`.trim();
  }
  const overfull = lines.find(l => l.includes('Overfull'));
  if (overfull) return overfull.trim();
  const underfull = lines.find(l => l.includes('Underfull'));
  if (underfull) return underfull.trim();
  const genericErr = lines.find(l => /error/i.test(l));
  if (genericErr) return genericErr.trim();
  return '';
};

// Lazy-load and compile LaTeX to PDF in-browser using a WASM engine
const compileWithWasmLatex = async (latex) => {
  const toBlob = (bytesOrBase64) => {
    if (bytesOrBase64 instanceof Uint8Array || Array.isArray(bytesOrBase64)) {
      return new Blob([bytesOrBase64], { type: 'application/pdf' });
    }
    if (typeof bytesOrBase64 === 'string') {
      const bin = atob(bytesOrBase64);
      const arr = new Uint8Array(bin.length);
      for (let i = 0; i < bin.length; i++) arr[i] = bin.charCodeAt(i);
      return new Blob([arr], { type: 'application/pdf' });
    }
    return null;
  };

  if (WASM_MODULE) {
    try {
      const mod = await import(/* @vite-ignore */ WASM_MODULE);
      if (mod?.PDFTeX?.new) {
        const pdftex = await mod.PDFTeX.new();
        const out = await pdftex.compile(latex);
        const blob = toBlob(out);
        if (!blob) throw new Error('Unsupported WASM engine output format');
        return blob;
      }
      if (typeof mod?.compile === 'function') {
        const out = await mod.compile(latex);
        const blob = toBlob(out);
        if (!blob) throw new Error('Unsupported WASM engine output format');
        return blob;
      }
      throw new Error('WASM module loaded, but no compatible API found');
    } catch (e) {
      const msg = (e && e.message) || String(e);
      if (/Cannot find module|Cannot resolve|Failed to resolve|not found/i.test(msg)) {
        throw new Error('Configured WASM module not found. Check VITE_WASM_LATEX_MODULE or install the engine.');
      }
      throw e;
    }
  }

  const g = typeof window !== 'undefined' ? window : {};
  if (g.SwiftLaTeX && typeof g.SwiftLaTeX.compile === 'function') {
    const out = await g.SwiftLaTeX.compile(latex);
    const blob = toBlob(out);
    if (!blob) throw new Error('SwiftLaTeX returned unsupported output format');
    return blob;
  }

  throw new Error('No WASM LaTeX engine configured. Set VITE_WASM_LATEX_MODULE to an importable module or load a global engine and enable VITE_USE_WASM_LATEX.');
};

export {
  escapeLatex,
  unescapeLatex,
  fetchWithTimeout,
  readJSONSafe,
  latexToBlocks,
  latexToHtml,
  htmlToLatex,
  summarizeLatexLog,
  compileWithWasmLatex,
};
