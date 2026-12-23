import { escapeLatex, splitLatexDocument } from '../../lib/latex';
import { CODE_ENVIRONMENT_RE, listingOptions, parseListing } from '../../lib/codeBlock';
import { mapCustomLatex } from '../../lib/customLatex';
import { ensureListingPreamble, ensureUsePackagesInPreamble } from '../../lib/preamble';

const normalizeProse = (out) => {
  // Avoid xcolor errors when "transparent" is accidentally used as a color name.
  out = out.replace(/\\colorbox\{transparent\}\{([^}]*)\}/gi, '$1');
  out = out.replace(/\\textcolor\{transparent\}\{([^}]*)\}/gi, '$1');

  // Normalize legacy/invalid hex colors that use `#rrggbb` directly.
  out = out.replace(/\\textcolor\{#([0-9a-fA-F]{3}|[0-9a-fA-F]{6})\}\{/g, (_m, hex) => {
    const h = String(hex || '');
    const v = h.length === 3 ? h.split('').map((c) => c + c).join('') : h;
    return `\\textcolor[HTML]{${v.toUpperCase()}}{`;
  });
  out = out.replace(/\\colorbox\{#([0-9a-fA-F]{3}|[0-9a-fA-F]{6})\}\{/g, (_m, hex) => {
    const h = String(hex || '');
    const v = h.length === 3 ? h.split('').map((c) => c + c).join('') : h;
    return `\\colorbox[HTML]{${v.toUpperCase()}}{`;
  });

  out = out.replace(/\\mintinline(?:\[[^\]]*\])?\{([^}]*)\}([^\s{])([\s\S]*?)\2/g, (_, _lang, _delim, code) => {
    return `\\texttt{${escapeLatex(String(code || ''))}}`;
  });
  out = out.replace(/\\mintinline(?:\[[^\]]*\])?\{([^}]*)\}\{([\s\S]*?)\}/g, (_, _lang, code) => {
    return `\\texttt{${escapeLatex(String(code || ''))}}`;
  });
  // The browser compiler has no minted package. Its code blocks become listings.
  out = out.replace(/^\s*\\usepackage(?:\[[^\]]*\])?\{minted\}\s*$/gmi, '');
  out = out.replace(/\\usepackage(\[[^\]]*\])?\{([^{}]*)\}/g, (command, options = '', names) => {
    const others = names.split(',').filter((name) => name.trim() && name.trim() !== 'minted');
    if (others.length === names.split(',').length) return command;
    return others.length ? `\\usepackage${options}{${others.join(',')}}` : '';
  });
  out = out.replace(/\\(?:setminted(?:inline)?|usemintedstyle)(?:\[[^\]]*\])?\{[^{}]*\}/g, '');

  return out;
};

const normalizeListings = (source) => {
  let out = '';
  let offset = 0;
  for (const match of source.matchAll(CODE_ENVIRONMENT_RE)) {
    out += normalizeProse(source.slice(offset, match.index));
    const [, env, content] = match;
    const minted = env === 'minted' && content.match(/^(?:\[[^\]]*\])?\{([^}]*)\}([\s\S]*)$/);
    if (minted) {
      const language = minted[1].trim();
      const options = language ? listingOptions(language, `[language=${language}]`) : '';
      const code = minted[2].replace(/^\r?\n/, '').replace(/\r?\n$/, '');
      out += `\\begin{lstlisting}${options}\n${code}\n\\end{lstlisting}`;
    } else if (env === 'lstlisting' && content.startsWith('[')) {
      const { code, language } = parseListing(content);
      const options = content.slice(0, content.length - code.length);
      out += `\\begin{lstlisting}${listingOptions(language, options)}${code}\\end{lstlisting}`;
    } else {
      out += match[0];
    }
    offset = match.index + match[0].length;
  }
  out += normalizeProse(source.slice(offset));
  return out;
};

export const normalizeLatexForPdf = (input) => {
  const source = String(input || '');
  const document = splitLatexDocument(source);
  const parts = [];
  let longest = 0;
  for (const run of source.matchAll(/\uE002+/g)) longest = Math.max(longest, run[0].length);
  const prefix = `\uE003${'\uE002'.repeat(longest + 1)}\uE003`;
  const packages = new Set();
  const masked = mapCustomLatex(document.body, (prose) => prose, (custom, _block, kind) => {
    if (kind === 'columns-open') packages.add('multicol');
    if (kind === 'tikz') packages.add('tikz');
    parts.push(custom);
    return `${prefix}${parts.length - 1}${prefix}`;
  });
  const preambleForPdf = packages.size && document.preamble
    ? ensureUsePackagesInPreamble(document.preamble, [...packages]) : document.preamble;
  const normalized = normalizeListings(preambleForPdf + masked + document.end);
  const out = parts.length ? normalized.replace(new RegExp(prefix + '(\\d+)' + prefix, 'g'), (_, id) => parts[id]) : normalized;
  if (!out.includes('\\begin{lstlisting}')) return out;
  const { preamble, body, end } = splitLatexDocument(out);
  return preamble ? ensureListingPreamble(preamble, body) + body + end : out;
};
