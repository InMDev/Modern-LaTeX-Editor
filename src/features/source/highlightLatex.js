const MATH_ENVIRONMENTS = new Set([
  'math', 'displaymath', 'equation', 'align', 'alignat', 'flalign', 'gather', 'multline', 'eqnarray',
]);
const LITERAL_ENVIRONMENTS = new Set(['verbatim', 'verbatim*', 'Verbatim', 'lstlisting', 'minted']);

// A display-only lexer: never interpret or rewrite the user's LaTeX.
export function highlightLatex(source) {
  const syntax = /\\(begin|end)([ \t]*)\{([a-zA-Z][\w*@-]*)\}|\\verb\*?(?<delimiter>[^a-zA-Z@*\s])[^\r\n]*?\k<delimiter>|%[^\r\n]*|\\[a-zA-Z@]+\*?|\\[^\r\n]|\$\$?|[{}\[\]&]|(?<paragraph>(?:\r\n|\r(?!\n)|\n)[ \t]*(?:\r\n?|\n))/gu;
  const tokens = [];
  let mathEnd = null;
  let cursor = 0;

  function add(type, text) {
    if (!text) return;
    const last = tokens[tokens.length - 1];
    if (last?.type === type) last.text += text;
    else tokens.push({ type, text });
  }

  for (let match; (match = syntax.exec(source)); ) {
    const [text, boundary, space, environment] = match;
    add(mathEnd ? 'math' : 'text', source.slice(cursor, match.index));

    if (boundary) {
      add('command', `\\${boundary}`);
      add('text', space);
      add('punctuation', '{');
      add('environment', environment);
      add('punctuation', '}');
      if (boundary === 'begin' && LITERAL_ENVIRONMENTS.has(environment)) {
        const end = source.indexOf(`\\end{${environment}}`, syntax.lastIndex);
        const stop = end === -1 ? source.length : end;
        add('literal', source.slice(syntax.lastIndex, stop));
        syntax.lastIndex = stop;
      } else if (boundary === 'begin' && !mathEnd && MATH_ENVIRONMENTS.has(environment.replace(/\*$/, ''))) {
        mathEnd = `\\end{${environment}}`;
      } else if (boundary === 'end' && mathEnd === `\\end{${environment}}`) {
        mathEnd = null;
      }
    } else if (match.groups.paragraph) {
      add(mathEnd ? 'math' : 'text', text);
      // A draft with unfinished inline math should not color later paragraphs.
      if (mathEnd === '$' || mathEnd === '\\)') mathEnd = null;
    } else if (match.groups.delimiter) {
      add('literal', text);
    } else if (text[0] === '%') {
      add('comment', text);
    } else if (text[0] === '$' || ['\\(', '\\)', '\\[', '\\]'].includes(text)) {
      if (mathEnd === '$' && text === '$$') {
        // In inline math the first dollar closes it; scan the next dollar again.
        add('math', '$');
        mathEnd = null;
        syntax.lastIndex -= 1;
      } else {
        add('math', text);
        if (mathEnd === text) mathEnd = null;
        else if (!mathEnd && !['\\)', '\\]'].includes(text)) {
          mathEnd = text === '\\(' ? '\\)' : text === '\\[' ? '\\]' : text;
        }
      }
    } else {
      add(text[0] === '\\' ? 'command' : 'punctuation', text);
    }

    cursor = syntax.lastIndex;
  }

  add(mathEnd ? 'math' : 'text', source.slice(cursor));
  return tokens;
}
