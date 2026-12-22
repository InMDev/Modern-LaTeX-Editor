import { CODE_ENVIRONMENT_RE, parseListing, toListingsLanguage } from './codeBlock';
import { customLatexRanges } from './customLatex';

const USEPACKAGE_RE = /\\(?:usepackage|RequirePackage)\s*(?:\[[^\]]*\]\s*)?\{([^}]*)\}/g;
const withoutComments = (text) => text.replace(/\\[%\\]|%[^\n]*/g, (part) => part.startsWith('%') ? '' : part);

const appendToPreamble = (preamble, lines) => {
  const block = lines.join('\n') + '\n';
  const boundary = preamble.lastIndexOf('\\begin{document}');
  if (boundary === -1) return `${preamble.trimEnd()}\n${block}`;
  return preamble.slice(0, boundary) + block + preamble.slice(boundary);
};

export const inferRequiredPackages = (latexBody) => {
  // Infer from the environment itself, without interpreting its literal sample as LaTeX.
  const body = String(latexBody || '').replace(CODE_ENVIRONMENT_RE, (_, env) => `\\begin{${env}}`);
  const required = new Set();
  if (/\\includegraphics\b/.test(body)) required.add('graphicx');
  if (/\\begin\{justify\}|\\justifying\b|\\justify\{/.test(body)) required.add('ragged2e');
  if (/\\href\{|\\url\{|\\hyperref\[/.test(body)) required.add('hyperref');
  if (/\\begin\{minted\}|\\mintinline\b|\\begin\{lstlisting\}|\\lstinline\b/.test(body)) required.add('listings');
  if (body.includes('multicols') || body.includes('tikzpicture')) {
    for (const [, , , kind] of customLatexRanges(String(latexBody))) {
      if (kind === 'columns-open') required.add('multicol');
      if (kind === 'tikz') required.add('tikz');
    }
  }
  return Array.from(required);
};

// These chooser languages have no driver in the bundled TeX Live listings package.
const PLAIN_LISTING_LANGUAGES = new Set(['javascript', 'typescript', 'rust', 'json', 'yaml', 'css']);
const LISTING_DEFAULTS = String.raw`\lstset{basicstyle=\ttfamily,columns=fullflexible,keepspaces=true,showstringspaces=false,tabsize=4,keywordstyle={},commentstyle={},stringstyle={}}`;

export const ensureListingPreamble = (preamble, body) => {
  const listings = Array.from(body.matchAll(CODE_ENVIRONMENT_RE)).filter((match) => match[1] === 'lstlisting');
  if (!listings.length) return preamble;
  const withPackage = ensureUsePackagesInPreamble(preamble, ['listings']);
  const active = withoutComments(withPackage);
  const declarations = /\\lstset\s*\{/.test(active) ? [] : [LISTING_DEFAULTS];
  const defined = new Set(Array.from(active.matchAll(/\\lst(?:definelanguage|alias)\s*\{([^{}]+)\}/gi), (m) => m[1].trim().toLowerCase()));
  for (const [, , content] of listings) {
    const { language } = parseListing(content);
    if (PLAIN_LISTING_LANGUAGES.has(language) && !defined.has(language)) {
      declarations.push(`\\lstdefinelanguage{${toListingsLanguage(language)}}{}`);
      defined.add(language);
    }
  }
  if (!declarations.length) return withPackage;
  return appendToPreamble(withPackage, declarations);
};

export const ensureUsePackagesInPreamble = (preambleWithBeginDoc, packageNames) => {
  const preamble = String(preambleWithBeginDoc || '');
  const wanted = (packageNames || []).map((p) => String(p || '').trim()).filter(Boolean);
  if (!wanted.length) return preamble;

  const existing = new Set();
  const active = withoutComments(preamble);
  let m;
  while ((m = USEPACKAGE_RE.exec(active))) {
    const inside = (m[1] || '').split(',').map((s) => s.trim()).filter(Boolean);
    for (const p of inside) existing.add(p);
  }

  const missing = wanted.filter((p) => !existing.has(p));
  if (!missing.length) return preamble;

  return appendToPreamble(preamble, missing.map((p) => `\\usepackage{${p}}`));
};
