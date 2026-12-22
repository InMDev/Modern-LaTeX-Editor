// Commands and environments interpreted by the visual renderer, including its layout primitives.
const bracedCommands = new Set((
  'section subsection subsubsection paragraph textbf textit textmd textup underline texttt textrm textsf justify'
).split(' '));
const visualCommands = new Set([...bracedCommands, ...(
  'fontsize selectfont tiny scriptsize footnotesize small normalsize large Large LARGE huge Huge ' +
  'textcolor colorbox href includegraphics hspace vspace newpage item par ' +
  'leftskip advance relax parindent dimexpr linewidth textbackslash textasciicircum textasciitilde'
).split(' ')]);
const visualEnvironments = new Set(['quote', 'quotation', 'flushleft', 'center', 'flushright', 'justify', 'itemize', 'enumerate']);
const literalEnvironments = new Set(['minted', 'lstlisting', 'verbatim', 'verbatim*', 'Verbatim']);

// Consume comments, escaped characters and inline literals together: their delimiters are data.
const syntax = /%[^\r\n]*|\\(begin|end)[ \t]*\{([^{}\s]+)\}|\\verb\*?([^\sA-Za-z@*])[^\r\n]*?\3|\\mintinline(?:\[[^\]]*\])?\{[^}]*\}(?:\{[^{}]*\}|([^\s{])[^\r\n]*?\4)|\\([A-Za-z@]+)(\*)?|\\[^\r\n]|\$\$?|[{}\[\]]/g;
const gap = /(?:[ \t\r\n]|%[^\r\n]*(?:\r\n?|\n))*/y;

function nextArgument(source, start) {
  gap.lastIndex = start;
  gap.exec(source);
  return gap.lastIndex;
}

// Braces nest in every argument. In [options], a ] inside a braced value does not close the option.
function argumentEnd(source, open) {
  const tokens = new RegExp(syntax);
  tokens.lastIndex = open + 1;
  let braces = source[open] === '{' ? 1 : 0;
  let brackets = source[open] === '[' ? 1 : 0;
  for (let tag; (tag = tokens.exec(source));) {
    if (tag[0] === '{') braces++;
    else if (tag[0] === '}' && braces) braces--;
    else if (!braces && tag[0] === '[') brackets++;
    else if (!braces && tag[0] === ']' && brackets) brackets--;
    if (!braces && !brackets) return tokens.lastIndex;
  }
  return source.length;
}

function literalEnd(source, from, environment) {
  const closing = `\\end{${environment}}`;
  const at = source.indexOf(closing, from);
  return at < 0 ? source.length : at + closing.length;
}

function environmentEnd(source, from, environment) {
  const tokens = new RegExp(syntax);
  tokens.lastIndex = from;
  let depth = 1;
  for (let tag; (tag = tokens.exec(source));) {
    const [, boundary, name] = tag;
    if (boundary === 'begin' && literalEnvironments.has(name)) {
      tokens.lastIndex = literalEnd(source, tokens.lastIndex, name);
    } else if (name === environment) {
      depth += boundary === 'begin' ? 1 : -1;
      if (!depth) return tokens.lastIndex;
    }
  }
  return source.length;
}

// Ordinary LaTeX control words with braced/optional arguments and named environments.
// An unfinished group/environment remains a single editable source region up to the end of the body.
export function* customLatexRanges(source) {
  const tokens = new RegExp(syntax);
  let mathClose = '';
  let mathStart = 0;
  for (let tag; (tag = tokens.exec(source));) {
    const [raw, boundary, environment, verbDelimiter, , command, star] = tag;
    if (mathClose) {
      if (raw === mathClose) mathClose = '';
      continue;
    }
    if (raw === '$' || raw === '$$' || raw === '\\[') {
      mathStart = tag.index;
      mathClose = raw === '\\[' ? '\\]' : raw;
      continue;
    }
    if (raw === '\\(') {
      // This delimiter is valid TeX, but the visual math renderer only supports dollar/\\[ delimiters.
      for (let token; (token = tokens.exec(source));) {
        if (token[0] === '\\)') break;
      }
      tokens.lastIndex ||= source.length;
      yield [tag.index, tokens.lastIndex, false];
      continue;
    }
    if (environment) {
      const standard = raw === `\\${boundary}{${environment}}`;
      if ((standard && visualEnvironments.has(environment)) || environment === 'document') continue;
      if (boundary === 'begin') {
        tokens.lastIndex = literalEnvironments.has(environment)
          ? literalEnd(source, tokens.lastIndex, environment)
          : environmentEnd(source, tokens.lastIndex, environment);
        if (standard && ['minted', 'lstlisting', 'verbatim'].includes(environment)) continue;
      }
      yield [tag.index, tokens.lastIndex, true];
    } else if (verbDelimiter) {
      yield [tag.index, tokens.lastIndex, false];
    } else if (command) {
      // The URL and image options are opaque; the link label is still ordinary visual prose.
      if (command === 'href' || command === 'url' || command === 'includegraphics') {
        if (command === 'includegraphics' && source[tokens.lastIndex] === '[') tokens.lastIndex = argumentEnd(source, tokens.lastIndex);
        if (source[tokens.lastIndex] === '{') {
          const close = source.indexOf('}', tokens.lastIndex + 1);
          tokens.lastIndex = close < 0 ? source.length : close + 1;
        }
      } else if (['hspace', 'vspace'].includes(command) && source[tokens.lastIndex] === '{') {
        tokens.lastIndex = argumentEnd(source, tokens.lastIndex);
      }
      const supportedArguments = !bracedCommands.has(command) || source[nextArgument(source, tokens.lastIndex)] === '{';
      if (visualCommands.has(command) && supportedArguments && (!star || ['hspace', 'vspace'].includes(command))) continue;
    }
    const symbol = raw.length === 2 && raw.startsWith('\\') && !'\\{}$&#%_'.includes(raw[1]);
    if (command || symbol) {
      let end = tokens.lastIndex;
      for (let open = nextArgument(source, end); source[open] === '{' || source[open] === '['; open = nextArgument(source, end)) {
        end = argumentEnd(source, open);
      }
      tokens.lastIndex = end;
      yield [tag.index, end, false];
    }
  }
  if (mathClose) yield [mathStart, source.length, false];
}

export function mapCustomLatex(source, prose, custom) {
  let output = '';
  let offset = 0;
  for (const [start, end, block] of customLatexRanges(source)) {
    output += prose(source.slice(offset, start)) + custom(source.slice(start, end), block);
    offset = end;
  }
  return output + prose(source.slice(offset));
}
