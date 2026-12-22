import { escapeLatex } from '../../lib/latex';

export const normalizeLatexForPdf = (input) => {
  let out = String(input || '');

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

  // Convert minted to listings to avoid pygmentize/shell-escape requirements on remote compilers.
  out = out.replace(/\\begin\{minted\}(?:\[[^\]]*\])?\{([^}]*)\}([\s\S]*?)\\end\{minted\}/g, (_, lang, body) => {
    const code = String(body || '').replace(/^\n/, '').replace(/\n$/, '');
    const safeLang = String(lang || '').trim();
    const opt = safeLang ? `[language=${safeLang}]` : '';
    return `\\begin{lstlisting}${opt}\n${code}\n\\end{lstlisting}`;
  });
  out = out.replace(/\\mintinline(?:\[[^\]]*\])?\{([^}]*)\}([^\s])([\s\S]*?)\2/g, (_, _lang, _delim, code) => {
    return `\\texttt{${escapeLatex(String(code || ''))}}`;
  });
  out = out.replace(/\\mintinline(?:\[[^\]]*\])?\{([^}]*)\}\{([\s\S]*?)\}/g, (_, _lang, code) => {
    return `\\texttt{${escapeLatex(String(code || ''))}}`;
  });
  out = out.replace(/^\s*\\usepackage(?:\[[^\]]*\])?\{minted\}\s*$/gmi, '');

  if (/\\begin\{lstlisting\}/.test(out) && !/\\usepackage(?:\[[^\]]*\])?\{listings\}/.test(out)) {
    const insertPoint = out.indexOf('\\begin{document}');
    if (insertPoint !== -1) {
      out = out.slice(0, insertPoint) + '\\usepackage{listings}\n' + out.slice(insertPoint);
    }
  }

  return out;
};

export function pdfFilename(source) {
  const titleMatch = String(source || '').match(/\\title\{([^}]*)\}/);
  return ((titleMatch?.[1] || 'document').trim().replace(/[^a-zA-Z0-9]+/g, '_').slice(0, 60) || 'document') + '.pdf';
}
