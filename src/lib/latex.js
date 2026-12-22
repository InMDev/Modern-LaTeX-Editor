// LaTeX helpers and WASM compiler integration
import katex from 'katex';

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

const toSafeCssLength = (raw) => {
  const s = String(raw).trim();
  if (!s) return null;
  // Keep a conservative subset that maps cleanly between LaTeX and CSS.
  if (/^-?(?:\d+|\d*\.\d+)(?:em|ex|pt|px|rem|%|cm|mm|in)$/i.test(s)) return s;
  return null;
};

const TEXURE_CODE_LANGS = [
  'text',
  'javascript',
  'typescript',
  'python',
  'java',
  'c',
  'cpp',
  'csharp',
  'go',
  'rust',
  'bash',
  'json',
  'yaml',
  'html',
  'css',
  'latex',
];

const highlightCodeHtml = (lang, code) => {
  const rawLang = String(lang).trim().toLowerCase();
  const normalizedLang = rawLang === 'ts' ? 'typescript' : rawLang === 'js' ? 'javascript' : rawLang;
  const src = String(code || '');
  if (!src) return '';

  const wrap = (type, text) => {
    const safe = escapeHtml(text);
    if (!type) return safe;
    const base = 'texure-tok';
    const cls =
      type === 'comment'
        ? `${base} texure-tok-comment text-slate-500 italic`
        : type === 'string'
          ? `${base} texure-tok-string text-emerald-700`
          : type === 'keyword'
            ? `${base} texure-tok-keyword text-purple-700`
            : type === 'number'
              ? `${base} texure-tok-number text-amber-700`
              : type === 'variable'
                ? `${base} texure-tok-variable text-sky-700`
                : type === 'tag'
                  ? `${base} texure-tok-tag text-rose-700`
                  : `${base} texure-tok-${type} text-slate-700`;
    return `<span class="${cls}">${safe}</span>`;
  };

  const jsLike = new Set(['javascript', 'typescript', 'java', 'c', 'cpp', 'csharp', 'go', 'rust']);
  const hashComment = new Set(['python', 'bash', 'yaml']);

  const patterns = [];
  patterns.push({ type: null, re: /\s+/y });

  if (normalizedLang === 'html') {
    patterns.push({ type: 'tag', re: /<\/?[A-Za-z][^>]*>/y });
  }

  if (jsLike.has(normalizedLang) || normalizedLang === 'css') {
    patterns.push({ type: 'comment', re: /\/\/[^\n]*/y });
    patterns.push({ type: 'comment', re: /\/\*[\s\S]*?\*\//y });
  } else if (hashComment.has(normalizedLang)) {
    patterns.push({ type: 'comment', re: /#[^\n]*/y });
  } else if (normalizedLang === 'latex') {
    patterns.push({ type: 'comment', re: /%[^\n]*/y });
  }

  if (normalizedLang === 'javascript' || normalizedLang === 'typescript') {
    patterns.push({ type: 'string', re: /`(?:\\[\s\S]|[^`\\])*`/y });
    patterns.push({ type: 'string', re: /"(?:\\.|[^"\\])*"/y });
    patterns.push({ type: 'string', re: /'(?:\\.|[^'\\])*'/y });
  } else if (normalizedLang === 'python') {
    patterns.push({ type: 'string', re: /'''[\s\S]*?'''/y });
    patterns.push({ type: 'string', re: /"""[\s\S]*?"""/y });
    patterns.push({ type: 'string', re: /"(?:\\.|[^"\\])*"/y });
    patterns.push({ type: 'string', re: /'(?:\\.|[^'\\])*'/y });
  } else if (normalizedLang === 'json') {
    patterns.push({ type: 'string', re: /"(?:\\.|[^"\\])*"/y });
  } else {
    patterns.push({ type: 'string', re: /"(?:\\.|[^"\\])*"/y });
    patterns.push({ type: 'string', re: /'(?:\\.|[^'\\])*'/y });
  }

  patterns.push({ type: 'number', re: /\b\d+(?:\.\d+)?\b/y });

  if (normalizedLang === 'bash') {
    patterns.push({ type: 'variable', re: /\$[A-Za-z_][A-Za-z0-9_]*/y });
  }
  if (normalizedLang === 'latex') {
    patterns.push({ type: 'keyword', re: /\\[A-Za-z@]+/y });
  }

  const keywordSets = {
    javascript: [
      'const', 'let', 'var', 'function', 'return', 'if', 'else', 'for', 'while', 'switch', 'case',
      'break', 'continue', 'class', 'extends', 'new', 'try', 'catch', 'finally', 'throw', 'import',
      'from', 'export', 'default', 'async', 'await', 'typeof', 'instanceof', 'true', 'false', 'null',
      'undefined',
    ],
    python: [
      'def', 'return', 'if', 'elif', 'else', 'for', 'while', 'break', 'continue', 'class', 'import',
      'from', 'as', 'try', 'except', 'finally', 'raise', 'with', 'lambda', 'pass', 'True', 'False',
      'None', 'async', 'await',
    ],
    json: ['true', 'false', 'null'],
    bash: ['if', 'then', 'fi', 'for', 'in', 'do', 'done', 'case', 'esac', 'while', 'until', 'function'],
  };

  const kw = keywordSets[normalizedLang] || (normalizedLang === 'typescript' ? keywordSets.javascript : null);
  if (kw && kw.length) {
    patterns.push({ type: 'keyword', re: new RegExp(`\\b(?:${kw.map((k) => k.replace(/[.*+?^${}()|[\\]\\\\]/g, '\\$&')).join('|')})\\b`, 'y') });
  }

  // Basic operators (covered by the fallback styling branch in `wrap`).
  if (jsLike.has(normalizedLang) || normalizedLang === 'python' || normalizedLang === 'bash') {
    patterns.push({ type: 'operator', re: /[=<>!:+\-*\/]+/y });
  }

  let i = 0;
  let out = '';
  while (i < src.length) {
    let matched = false;
    for (const p of patterns) {
      p.re.lastIndex = i;
      const m = p.re.exec(src);
      if (!m) continue;
      out += wrap(p.type, m[0]);
      i = p.re.lastIndex;
      matched = true;
      break;
    }
    if (!matched) {
      out += escapeHtml(src[i]);
      i += 1;
    }
  }
  return out;
};

const buildCodeBlockHtml = (lang, code) => {
  const langId = String(lang || '').trim() || 'text';
  const safeLang = escapeHtml(langId);
  const codeText = String(code || '');
  const encoded = encodeURIComponent(codeText);
  const highlighted = highlightCodeHtml(langId, codeText);

  const options = TEXURE_CODE_LANGS.map((l) => {
    const selected = l === safeLang ? ' selected' : '';
    return `<option value="${escapeHtml(l)}"${selected}>${escapeHtml(l)}</option>`;
  }).join('');

  return [
    `<div class="texure-codeblock not-prose my-4 border border-slate-200 rounded-lg overflow-hidden bg-slate-50" contenteditable="false" data-texure-code-lang="${safeLang}" data-texure-code="${encoded}">`,
    `  <div class="flex items-center gap-2 px-2 py-1 bg-white border-b border-slate-200">`,
    `    <select class="texure-code-lang text-xs font-medium text-slate-700 px-2 py-1 rounded border border-slate-200 bg-white">`,
    `      ${options}`,
    `    </select>`,
    `    <span class="text-[11px] text-slate-500">Code</span>`,
    `  </div>`,
    `  <div class="relative">`,
    `    <pre class="texure-code-preview absolute inset-0 m-0 p-3 overflow-auto font-mono text-sm leading-5 whitespace-pre text-slate-800 pointer-events-none select-none" aria-hidden="true"><code class="whitespace-pre">${highlighted}</code></pre>`,
    `    <textarea class="texure-code-input relative z-10 w-full min-h-[120px] p-3 font-mono text-sm leading-5 bg-transparent text-transparent caret-slate-800 focus:outline-none resize-none overflow-auto" spellcheck="false">${escapeHtml(codeText)}</textarea>`,
    `  </div>`,
    `</div>`,
  ].join('\n');
};

const LATEX_ESCAPES = {
  '\\': '\\textbackslash{}',
  '^': '\\textasciicircum{}',
  '~': '\\textasciitilde{}',
};

// Single pass so the braces of `\textbackslash{}` are not escaped again.
const escapeLatex = (text) => text.replace(/[\\{}$&#%_^~]/g, (c) => LATEX_ESCAPES[c] || `\\${c}`);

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

// Indentation blocks `{\leftskip=<len>\relax ... \par}` (or `{\advance\leftskip by <len>\relax ... \par}` inside an
// alignment environment) from the visual editor can nest, so match the group by braces.
// Code, \verb, math and comments are scopes whose braces don't count and whose leftskip text is never converted.
// URL arguments are scanned whole: hyperref reads `%` and `#` in them literally.
// Escaped `\\`, `\$`, `\%`, `\{`, `\}` are consumed (last alternative) so they never open a scope.
const CODE_SPAN_RE = /\\begin\{(verbatim|lstlisting|minted)\}[\s\S]*?\\end\{\1\}|\\mintinline(?:\[[^\]]*\])?\{[^}]*\}(?:\{[^{}]*\}|([^\s{])[\s\S]*?\2)|\\(?:href|url)\{[^{}]*\}|\\verb\*?([^\sA-Za-z*])[^\n]*?\3|\\\[[\s\S]*?\\\]|\$\$[\s\S]*?\$\$|\$(?:\\[\s\S]|[^$\\])+?\$|%[^\n]*|(\\[\\$%{}])/g;
const findCodeSpans = (s) => Array.from(s.matchAll(CODE_SPAN_RE))
  .filter((m) => m[4] === undefined)
  .map((m) => [m.index, m.index + m[0].length]);
// Spans are sorted and disjoint.
const codeSpanAt = (spans, k) => {
  let lo = 0;
  let hi = spans.length - 1;
  while (lo <= hi) {
    const mid = (lo + hi) >> 1;
    const [from, to] = spans[mid];
    if (k < from) hi = mid - 1;
    else if (k >= to) lo = mid + 1;
    else return spans[mid];
  }
  return undefined;
};
const findLeftskipEnd = (s, open, spans) => {
  let depth = 0;
  for (let k = open; k < s.length; k += 1) {
    const span = codeSpanAt(spans, k);
    if (span) { k = span[1] - 1; continue; }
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
const replaceLeftskipGroups = (input, render) => {
  const s = String(input || '');
  const spans = findCodeSpans(s);
  // Local regex: render() recurses into this function.
  const head = /\{\\(?:leftskip\s*=|advance\\leftskip\s+by)\s*([^}]+?)\\relax/g;
  let out = '';
  let last = 0;
  let m;
  while ((m = head.exec(s))) {
    const inCode = codeSpanAt(spans, m.index);
    if (inCode) { head.lastIndex = inCode[1]; continue; }
    // An odd run of backslashes escapes the brace (`\{`); an even run is line breaks before a real group.
    let slashes = 0;
    while (s[m.index - 1 - slashes] === '\\') slashes += 1;
    if (slashes % 2) continue;
    const end = findLeftskipEnd(s, m.index, spans);
    if (end < 0) continue;
    const body = s.slice(head.lastIndex, end);
    const par = body.match(/\\par\s*$/);
    if (!par) continue;
    out += s.slice(last, m.index) + render(m[1], body.slice(0, par.index), s.slice(m.index, end + 1), enclosingAlignEnv(s, m.index, spans));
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

// Nesting depth and total absolute indent (px, or null when font-relative) across the recursive body conversions.
let leftskipDepth = 0;
let leftskipTotal = { unit: null, value: 0 };
// Inside center or flushright, \leftskip holds the alignment glue, which an absolute `\leftskip=` replaces.
let leftskipInGlueAlign = false;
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
const convertLatexSegments = (input) => {
  let content = String(input || '');

  const TEXURE_IMAGE_PREFIX = 'texure-image:';
  const TRANSPARENT_GIF =
    'data:image/gif;base64,R0lGODlhAQABAIAAAAAAAP///ywAAAAAAQABAAACAUwAOw==';

  const renderMath = (math, displayMode) => {
    try {
      return katex.renderToString(math, { displayMode, throwOnError: false, trust: false });
    } catch {
      return '<span class="text-red-500">Error</span>';
    }
  };

  const protectedBlocks = [];
  const protect = (str, block = false) => {
    protectedBlocks.push({ html: str, block });
    return `__PROTECTED_BLOCK_${protectedBlocks.length - 1}__`;
  };
  const protectBlock = (str) => protect(str, true);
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
    // The editor's sanitizer keeps only relative and pt/px lengths, so absolute units become px (TeX: 72.27pt = 1in).
    if (PX_PER_UNIT[unit]) {
      const px = num * PX_PER_UNIT[unit];
      return Math.abs(px) <= MAX_INDENT_PX ? `${fmt(px)}px` : null;
    }
    return Math.abs(num) <= MAX_INDENT_EM ? `${fmt(num)}${unit}` : null;
  };

  // Images: store local images in the document as `texure-image:<id>` placeholders.

  // PROTECT BLOCKS
  const renderLeftskip = (len, inner, source, env) => {
    const absolute = /^\{\\leftskip/.test(source);
    const glueAlign = env ? env === 'center' || env === 'flushright' : leftskipInGlueAlign;
    const own = toIndentMeasure(len);
    // TeX sets an absolute `\leftskip=` while CSS margins add up, so a nested one shows its distance from the parent.
    const base = leftskipTotal;
    const delta = absolute && leftskipDepth > 0 && base ? addMeasure(own, { unit: base.unit, value: -base.value }) : null;
    const cssLen = absolute && leftskipDepth > 0
      ? (delta ? latexLengthToCssLength(`${Math.round(delta.value * 1000) / 1000}${delta.unit || 'px'}`) : null)
      : latexLengthToCssLength(len);
    // Kept as exact, non-editable source: a length the editor cannot show (\parindent, glue, \dimexpr), a nested
    // absolute indent whose distance from its parent mixes units, or an absolute one that cancels centering glue.
    if (!cssLen || (absolute && glueAlign)) {
      const latexCmd = escapeHtml(source);
      return protectBlock(`<div class="my-2 bg-slate-200/40 border border-dashed border-slate-400 rounded-sm w-full whitespace-pre-wrap font-mono text-xs" contenteditable="false" data-texure-latex="${latexCmd}" title="${latexCmd}">${escapeHtml(source)}</div>`);
    }
    const css = cssLen ? `margin-left: ${escapeHtml(cssLen)}` : '';
    const style = css ? ` style="${css}"` : '';
    leftskipDepth += 1;
    leftskipTotal = absolute ? own : addMeasure(base, own);
    const outerGlueAlign = leftskipInGlueAlign;
    leftskipInGlueAlign = glueAlign;
    let segments;
    try {
      segments = convertLatexSegments(inner);
    } finally {
      leftskipDepth -= 1;
      leftskipTotal = base;
      leftskipInGlueAlign = outerGlueAlign;
    }
    const indent = (body, tag = 'div') => {
      const token = protectBlock(`<${tag}${style}>${body}</${tag}>`);
      if (cssLen) protectedBlocks[protectedBlocks.length - 1].indent = { margin: escapeHtml(cssLen), body };
      return token;
    };
    // An indented paragraph stays a <p> so it keeps the editor's paragraph styling (justification) after a rebuild.
    if (segments.length === 1 && segments[0].kind === 'run') return indent(segments[0].inner, css ? 'p' : 'div');
    // A single indented heading/quote/paragraph carries the margin itself so Tab edits the same element.
    if (css && segments.length === 1 && /^(?:p|h[1-4]|blockquote)$/.test(segments[0].kind)) {
      return protectBlock(addInlineStyle(segments[0].html, css));
    }
    return indent(segments.map((seg) => seg.html).join(''));
  };
  content = replaceLeftskipGroups(content, renderLeftskip);
  content = content
    .replace(/\\begin\{verbatim\}([\s\S]*?)\\end\{verbatim\}/g, (_, c) => {
      const code = String(c || '').replace(/^\n/, '').replace(/\n$/, '');
      return protectBlock(buildCodeBlockHtml('text', code));
    })
    .replace(/\\begin\{minted\}(?:\[[^\]]*\])?\{([^}]*)\}([\s\S]*?)\\end\{minted\}/g, (_, lang, c) => {
      const code = String(c || '').replace(/^\n/, '').replace(/\n$/, '');
      return protectBlock(buildCodeBlockHtml(lang, code));
    })
    .replace(/\\begin\{lstlisting\}(?:\[([^\]]*)\])?([\s\S]*?)\\end\{lstlisting\}/g, (_, optText, c) => {
      const opts = String(optText || '');
      const langMatch = opts.match(/(?:^|,)\s*language\s*=\s*([^,\]]+)\s*(?:,|$)/i);
      const rawLang = (langMatch?.[1] || 'text').trim();
      const normalized = (() => {
        const l = rawLang.toLowerCase();
        if (!l || l === 'text') return 'text';
        if (l === 'javascript' || l === 'js') return 'javascript';
        if (l === 'python' || l === 'py') return 'python';
        if (l === 'bash' || l === 'sh' || l === 'shell') return 'bash';
        if (l === 'json') return 'json';
        if (l === 'yaml' || l === 'yml') return 'yaml';
        if (l === 'html') return 'html';
        if (l === 'css') return 'css';
        if (l === 'tex' || l === 'latex') return 'latex';
        if (l.includes('c++') || l === 'cpp') return 'cpp';
        if (l.includes('sharp') || l === 'c#' || l === 'csharp') return 'csharp';
        if (l === 'java') return 'java';
        if (l === 'go') return 'go';
        if (l === 'rust') return 'rust';
        if (l === 'c') return 'c';
        return 'text';
      })();
      const code = String(c || '').replace(/^\n/, '').replace(/\n$/, '');
      return protectBlock(buildCodeBlockHtml(normalized, code));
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
      return protectBlock(`<div class="math-block not-prose my-4 text-center cursor-pointer hover:bg-blue-50 transition-colors rounded py-2" contenteditable="false" data-latex="${encodeURIComponent(m)}">${renderMath(m, true)}</div>`);
    })
    .replace(/\$\$([\s\S]*?)\$\$/g, (_, m) => {
      return protectBlock(`<div class="math-block not-prose my-4 text-center cursor-pointer hover:bg-blue-50 transition-colors rounded py-2" contenteditable="false" data-latex="${encodeURIComponent(m)}">${renderMath(m, true)}</div>`);
    })
    .replace(/(?<!\\)\$([^$]+?)\$/g, (_, m) => {
      return protect(`<span class="math-inline not-prose px-1 cursor-pointer hover:bg-blue-50 transition-colors rounded" contenteditable="false" data-latex="${encodeURIComponent(m)}">${renderMath(m, false)}</span>`);
    })
    // Manual spacing / pagination
    .replace(/\\hspace\*?\{([^}]*)\}/g, (_, len) => {
      const raw = String(len || '').trim();
      const cssLen = toSafeCssLength(raw);
      const style = cssLen ? ` style="width: ${escapeHtml(cssLen)}"` : '';
      const title = escapeHtml(`\\hspace{${raw}}`);
      const latexCmd = escapeHtml(`\\hspace{${raw}}`);
      return protect(`<span class="inline-block align-baseline bg-slate-200/70 border border-dashed border-slate-400 rounded-sm" contenteditable="false" data-texure-latex="${latexCmd}" title="${title}"${style}>&nbsp;</span>`);
    })
    .replace(/\\vspace\*?\{([^}]*)\}/g, (_, len) => {
      const raw = String(len || '').trim();
      const cssLen = toSafeCssLength(raw);
      const style = cssLen ? ` style="height: ${escapeHtml(cssLen)}"` : '';
      const title = escapeHtml(`\\vspace{${raw}}`);
      const latexCmd = escapeHtml(`\\vspace{${raw}}`);
      return protectBlock(`<div class="my-2 bg-slate-200/40 border border-dashed border-slate-400 rounded-sm w-full" contenteditable="false" data-texure-latex="${latexCmd}" title="${title}"${style}></div>`);
    })
    .replace(/\\newpage\b/g, () => {
      const latexCmd = escapeHtml(`\\newpage`);
      return protectBlock(`<div class="my-6 border-t border-dashed border-slate-400 text-[10px] text-slate-500 text-center" contenteditable="false" data-texure-latex="${latexCmd}" title="\\newpage">\\newpage</div>`);
    });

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

  // A visual list item stores its indentation as a leftskip block inside the item.
  // Only an item whose whole body is that block gets the margin, so Shift+Tab reverses the same adjustment.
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
    const indent = protectedBlocks[placeholderId(body)]?.indent;
    if (indent) {
      styles.push('margin-left: ' + indent.margin);
      body = protect(indent.body);
    }
    const style = styles.length ? ' style="' + styles.join('; ') + '"' : '';
    return { check, html: `<li${style}>${check ? `${check} ` : ''}${body}</li>` };
  };
  const renderList = (tag, inner) => {
    const items = splitListItems(inner).filter((t) => t.trim()).map(renderLi);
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
  content = replaceBraced(content, /\\href\{([^{}]*)\}/, (body, m) => `<a href="${m[1]}">${body}</a>`);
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
    .replace(/\\includegraphics\[((?:[^\]]|\](?!\{))*)\]\{([\s\S]*?)\}/g, (_, optsText, src) => {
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
      if (raw.startsWith(TEXURE_IMAGE_PREFIX)) {
        const id = raw.slice(TEXURE_IMAGE_PREFIX.length).trim();
        const safeId = id.replace(/"/g, '&quot;');
        const attrs = [
          `data-texure-image-id="${safeId}"`,
          widthFrac != null && Number.isFinite(widthFrac) ? `data-texure-img-width="${String(widthFrac)}"` : '',
          angleDeg != null && Number.isFinite(angleDeg) ? `data-texure-img-angle="${String(angleDeg)}"` : '',
        ].filter(Boolean).join(' ');
        return `<img src="${TRANSPARENT_GIF}" ${attrs} alt="" style="max-width:100%" />`;
      }
      const safeSrc = raw.replace(/"/g, '&quot;');
      const attrs = [
        widthFrac != null && Number.isFinite(widthFrac) ? `data-texure-img-width="${String(widthFrac)}"` : '',
        angleDeg != null && Number.isFinite(angleDeg) ? `data-texure-img-angle="${String(angleDeg)}"` : '',
      ].filter(Boolean).join(' ');
      return `<img src="${safeSrc}" ${attrs} style="max-width:100%" />`;
    })
    .replace(/\\includegraphics\{([\s\S]*?)\}/g, (_, src) => {
      const raw = String(src || '').trim();
      if (raw.startsWith(TEXURE_IMAGE_PREFIX)) {
        const id = raw.slice(TEXURE_IMAGE_PREFIX.length).trim();
        const safeId = id.replace(/"/g, '&quot;');
        return `<img src="${TRANSPARENT_GIF}" data-texure-image-id="${safeId}" data-texure-img-width="1" alt="" style="max-width:100%" />`;
      }
      const safeSrc = raw.replace(/"/g, '&quot;');
      return `<img src="${safeSrc}" data-texure-img-width="1" style="max-width:100%" />`;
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
    return { kind: seg.kind, inner: html, html: seg.kind === 'run' ? `<p>${html}</p>` : html };
  });
};

const latexToHtml = (latex) => {
  if (!latex) return "";
  const source = String(latex).replace(/\r\n?/g, '\n');
  const bodyMatch = source.match(/\\begin{document}([\s\S]*?)\\end{document}/);
  return convertLatexSegments(bodyMatch ? bodyMatch[1] : source).map((seg) => seg.html).join('');
};

const htmlToLatex = (html) => {
  if (!html) return "";
  // Reparsing a live contenteditable as HTML moves a browser-created list out
  // of its styled paragraph and discards unsaved form control values.
  const tempDiv = typeof html === 'string' ? document.createElement('div') : html;
  if (typeof html === 'string') tempDiv.innerHTML = html;

  const stripZeroWidth = (text) => String(text || '').replace(/[\u200B\uFEFF]/g, '');

  const normalizeTexureLatex = (cmd) => {
    const s = String(cmd);
    // Historical bug: some placeholders stored commands like `\\newpage` (double slash).
    // Normalize the common texure placeholders back to a single leading backslash.
    if (/^\\\\(hspace|vspace|newpage)\b/.test(s)) return s.slice(1);
    return s;
  };

  const getStyle = (node, prop) => node.style[prop];

  const cssLengthToLatexLength = (raw) => {
    const fmt = (num) => {
      const s = String(Math.round(num * 1000) / 1000);
      return s.includes('.') ? s.replace(/0+$/, '').replace(/\.$/, '') : s;
    };
    const s = String(raw || '').trim().toLowerCase();
    const m = s.match(/^(-?(?:\d+|\d*\.\d+))\s*(px|pt|em|ex|rem|cm|mm|in)\s*$/i);
    if (!m) return null;
    const num = Number(m[1]);
    if (!Number.isFinite(num) || Math.abs(num) < 1e-9) return null;
    const unit = m[2].toLowerCase();
    if (unit === 'px') {
      const pt = num * 0.75; // 1px ≈ 0.75pt
      return `${fmt(pt)}pt`;
    }
    if (unit === 'rem') return `${fmt(num)}em`;
    return `${fmt(num)}${unit}`;
  };

  const toListingsLanguage = (rawLang) => {
    const l = String(rawLang || '').trim().toLowerCase();
    if (!l || l === 'text' || l === 'plain' || l === 'plaintext') return null;
    if (l === 'js' || l === 'javascript') return 'JavaScript';
    if (l === 'ts' || l === 'typescript') return 'JavaScript';
    if (l === 'py' || l === 'python') return 'Python';
    if (l === 'c++' || l === 'cpp') return 'C++';
    if (l === 'c#' || l === 'csharp') return '[Sharp]C';
    if (l === 'bash' || l === 'sh' || l === 'shell') return 'bash';
    if (l === 'json') return 'JSON';
    if (l === 'yaml' || l === 'yml') return 'yaml';
    if (l === 'html') return 'HTML';
    if (l === 'css') return 'CSS';
    if (l === 'latex' || l === 'tex') return 'TeX';
    if (l === 'java') return 'Java';
    if (l === 'go') return 'Go';
    if (l === 'rust') return 'Rust';
    if (l === 'c') return 'C';
    return null;
  };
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

  // Shields user blank lines in display math from the output's blank-line collapse.
  let mathNewline = '\n';
  let mathNewlines = 0;
  // Display math and raw source blocks keep their exact line breaks through the blank-line collapse below.
  const shieldNewlines = (text) => text.replace(/\n/g, () => {
    mathNewlines += 1;
    return mathNewline;
  });
  const insideIndentOrAlignment = (node) => {
    for (let el = node.parentElement; el && el !== tempDiv; el = el.parentElement) {
      if (ENV_BY_ALIGN.has(el.style.textAlign)) return true;
      if (cssLengthToLatexLength(el.style.marginLeft || el.style.paddingLeft || el.style.textIndent)) return true;
    }
    return false;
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
      const texureLatex = node.getAttribute('data-texure-latex');
      if (texureLatex) {
        const cmd = shieldNewlines(normalizeTexureLatex(texureLatex));
        const tag = node.tagName.toLowerCase();
        if (tag === 'div' || tag === 'p' || tag === 'pre') return `\n${cmd}\n`;
        return cmd;
      }

      if (node.classList.contains('texure-codeblock')) {
        const lang = (node.getAttribute('data-texure-code-lang') || 'text').trim();
        const encoded = node.getAttribute('data-texure-code') || '';
        const textarea = node.querySelector('textarea');
        const code = encoded ? decodeURIComponent(encoded) : (textarea?.value || textarea?.textContent || '');
        const safeCode = String(code || '').replace(/^\n/, '').replace(/\n$/, '');
        const langOpt = toListingsLanguage(lang);
        const opt = langOpt ? `[language=${langOpt}]` : '';
        return `\n\\begin{lstlisting}${opt}\n${safeCode}\n\\end{lstlisting}\n`;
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
        const safeCode = String(code || '').replace(/^\n/, '').replace(/\n$/, '');
        const listingLang = toListingsLanguage(lang);
        const opt = listingLang ? `[language=${listingLang}]` : '';
        return `\n\\begin{lstlisting}${opt}\n${safeCode}\n\\end{lstlisting}\n`;
      }

      const inlineCode = tagName === 'code' || node.classList.contains('texure-inline-code') || isNotionInlineCodeStyle(node);
      if (inlineCode && !stripZeroWidth(node.textContent).trim()) return '';
      let childContent = Array.from(node.childNodes, (child) => traverse(child, inCode || inlineCode)).join('');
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
      const marginRight = getStyle(node, 'marginRight');
      const paddingLeft = getStyle(node, 'paddingLeft');
      const paddingRight = getStyle(node, 'paddingRight');
      const textIndent = getStyle(node, 'textIndent');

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
            prefix += `{\\fontsize{${size}pt}{${baseline}pt}\\selectfont `;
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

      // An alignment environment resets \leftskip, so an aligned indent must be added inside it.
      const leftskip = (body, raw = marginLeft) => {
        const len = cssLengthToLatexLength(raw);
        if (!len) return body;
        if (alignEnv && body.startsWith(alignOpen) && body.endsWith(alignClose)) {
          const inner = body.slice(alignOpen.length, body.length - alignClose.length).replace(/^\n+|\n+$/g, '');
          return `${alignOpen}{\\advance\\leftskip by ${len}\\relax\n${inner}\n\\par}${alignClose}`;
        }
        // CSS margins add up and an alignment environment owns \leftskip, so inside either the indent must be relative.
        const op = insideIndentOrAlignment(node) ? `\\advance\\leftskip by ${len}` : `\\leftskip=${len}`;
        return `\n{${op}\\relax\n${body}\n\\par}\n`;
      };
      const hasContent = (n) => !!n && (n.nodeType === 1 ? (n.tagName.toLowerCase() !== 'br' && (!!stripZeroWidth(n.textContent).trim() || !!n.querySelector?.('img, .math-inline') || n.tagName.toLowerCase() === 'img')) : n.nodeType === 3 && !!stripZeroWidth(n.textContent).trim());
      const siblingsHaveContent = (start, step) => {
        for (let n = start; n; n = n[step]) if (hasContent(n)) return true;
        return false;
      };

      switch (tagName) {
        case 'h1': return leftskip(prefix + `\n\\section{${childContent}}\n` + suffix);
        case 'h2': return leftskip(prefix + `\n\\subsection{${childContent}}\n` + suffix);
        case 'h3': return leftskip(prefix + `\n\\subsubsection{${childContent}}\n` + suffix);
        case 'h4': return leftskip(prefix + `\n\\paragraph{${childContent}}\n` + suffix);
        case 'b': case 'strong': return prefix + `\\textbf{${childContent}}` + suffix;
        case 'i': case 'em': return prefix + `\\textit{${childContent}}` + suffix;
        case 'u': return prefix + `\\underline{${childContent}}` + suffix;
        // Backslashes and braces are percent-encoded so the parser can find the argument again;
        // `\%` and `\#` keep the URL intact when \href sits inside another command's argument.
        case 'a': {
          const url = String(node.getAttribute('href') || '').replace(/[\\{}]/g, encodeURIComponent).replace(/[%#]/g, '\\$&');
          return prefix + `\\href{${url}}{${childContent}}` + suffix;
        }
        case 'img': {
          const texureId = node.getAttribute('data-texure-image-id');
          const src = node.getAttribute('src') || '';
          const ref = texureId ? `texure-image:${texureId}` : src;
          const widthAttr = node.getAttribute('data-texure-img-width');
          const angleAttr = node.getAttribute('data-texure-img-angle');
          const opts = [];
          const widthFrac = widthAttr != null ? Number(widthAttr) : NaN;
          if (Number.isFinite(widthFrac) && widthFrac > 0) {
            if (Math.abs(widthFrac - 1) < 1e-6) opts.push('width=\\linewidth');
            else opts.push(`width=${String(widthFrac)}\\linewidth`);
          } else {
            opts.push('width=\\linewidth');
          }
	          const angleDeg = angleAttr != null ? Number(angleAttr) : NaN;
	          if (Number.isFinite(angleDeg) && Math.abs(angleDeg) > 1e-6) opts.push(`angle=${String(angleDeg)}`);
	          const optText = `[${opts.join(',')}]`;
	          return prefix + `\\includegraphics${optText}{${ref}}` + suffix;
	        }
        case 'ul': return prefix + `\n\\begin{itemize}\n${childContent}\\end{itemize}\n` + suffix;
        case 'ol': return prefix + `\n\\begin{enumerate}\n${childContent}\\end{enumerate}\n` + suffix;
        case 'li': {
            // A checkbox inside a nested list belongs to that nested item.
            const isCheck = Array.from(node.querySelectorAll('input[type="checkbox"]')).some((box) => box.closest('li') === node);
            const contents = leftskip(prefix + childContent.trimStart() + suffix).trim();
            return `  \\item${isCheck ? '[$\\square$] ' : ' '}${contents}\n`;
        }
        case 'br':
          // Only a break between content is an explicit line break; trailing/empty-line <br> is contentEditable filler.
          return siblingsHaveContent(node.previousSibling, 'previousSibling') && siblingsHaveContent(node.nextSibling, 'nextSibling') ? '\\\\' : '';
        case 'blockquote': {
          return leftskip(`\n\\begin{quote}\n${prefix}${childContent}${suffix}\n\\end{quote}\n`);
        }
        case 'div':
        case 'p': {
          const hasIndentStyle = !!(marginLeft || marginRight || paddingLeft || paddingRight || textIndent);
          if (hasIndentStyle) {
            const raw = marginLeft || paddingLeft || textIndent;
            if (cssLengthToLatexLength(raw)) return leftskip(prefix + childContent + suffix, raw);
          }
          if (align === 'left' || align === 'center' || align === 'right' || align === 'justify') return prefix + childContent.trim() + suffix;
          return prefix + `\n\n${childContent}\n\n` + suffix;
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
  if (mathNewlines === 0) return collapse(raw).trim();
  // Bounded by U+E001, a U+E000 run longer than any in the content cannot occur in or straddle it.
  let longest = 0;
  for (const run of raw.matchAll(/\uE000+/g)) longest = Math.max(longest, run[0].length);
  mathNewline = `\uE001${'\uE000'.repeat(longest + 1)}\uE001`;
  return collapse(serialize()).replaceAll(mathNewline, '\n').trim();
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
const isWasmLatexEngineConfigured = () => {
  if (WASM_MODULE) return true;
  const g = typeof window !== 'undefined' ? window : {};
  return !!(g.SwiftLaTeX && typeof g.SwiftLaTeX.compile === 'function');
};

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
  latexToHtml,
  htmlToLatex,
  summarizeLatexLog,
  isWasmLatexEngineConfigured,
  compileWithWasmLatex,
};
