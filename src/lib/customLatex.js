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

// Code, \verb, math and comments are scopes whose braces don't count and whose leftskip text is never converted.
// URL arguments are scanned whole: hyperref reads `%` and `#` in them literally.
// Escaped `\\`, `\$`, `\%`, `\{`, `\}` are consumed (last alternative) so they never open a scope.
const CODE_SPAN_RE = /\\begin\{(verbatim|lstlisting|minted)\}[\s\S]*?\\end\{\1\}|\\mintinline(?:\[[^\]]*\])?\{[^}]*\}(?:\{[^{}]*\}|([^\s{])[\s\S]*?\2)|\\(?:href|url)\{[^{}]*\}|\\verb\*?([^\sA-Za-z*])[^\n]*?\3|\\\[[\s\S]*?\\\]|\$\$[\s\S]*?\$\$|\$(?:\\[\s\S]|[^$\\])+?\$|%[^\r\n]*|(\\[\\$%{}])/g;
export const findCodeSpans = (s) => Array.from(s.matchAll(CODE_SPAN_RE))
  .filter((m) => m[4] === undefined)
  .map((m) => [m.index, m.index + m[0].length]);
// Spans are sorted and disjoint.
export const codeSpanAt = (spans, k) => {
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
export const findScopedGroupEnd = (s, open, spans) => {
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
const FOOTNOTE_HEAD = /\\footnote\s*(?:\[(\d+)\]\s*)?\{/y;
export function footnoteHead(source, start = 0) {
  FOOTNOTE_HEAD.lastIndex = start;
  return FOOTNOTE_HEAD.exec(source);
}

// Scan from this note's opening brace so a dollar sign or comment in an earlier opaque
// fragment cannot swallow this note's delimiters. Only standalone braces affect depth.
export function footnoteEnd(source, open) {
  const tokens = new RegExp(CODE_SPAN_RE.source + '|[{}]', 'g');
  tokens.lastIndex = open + 1;
  let depth = 1;
  for (let token; (token = tokens.exec(source));) {
    if (token[0] === '{') depth++;
    else if (token[0] === '}' && --depth === 0) return token.index;
  }
  return -1;
}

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
export function* customLatexRanges(source, includeMath = false) {
  const tokens = new RegExp(syntax);
  let mathClose = '';
  let mathStart = 0;
  for (let tag; (tag = tokens.exec(source));) {
    const [raw, boundary, environment, verbDelimiter, , command, star] = tag;
    if (mathClose) {
      if (raw === mathClose) {
        if (includeMath) yield [mathStart, tokens.lastIndex, raw !== '$', 'math'];
        mathClose = '';
      }
      continue;
    }
    if (raw === '$' || raw === '$$' || raw === '\\[') {
      mathStart = tag.index;
      mathClose = raw === '\\[' ? '\\]' : raw;
      continue;
    }
    if (raw === '\\(') {
      let closed = false;
      for (let token; (token = tokens.exec(source));) {
        if (token[0] === '\\)') { closed = true; break; }
      }
      tokens.lastIndex ||= source.length;
      if (closed && includeMath) yield [tag.index, tokens.lastIndex, false, 'math'];
      else yield [tag.index, tokens.lastIndex, false];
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
      if (command === 'footnote' && !star) {
        const head = footnoteHead(source, tag.index);
        if (head) {
          const close = footnoteEnd(source, tag.index + head[0].length - 1);
          if (close >= 0) {
            tokens.lastIndex = close + 1;
            yield [tag.index, tokens.lastIndex, false, 'footnote'];
            continue;
          }
        }
      }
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

export function mapCustomLatex(source, prose, custom, includeMath = false) {
  let output = '';
  let offset = 0;
  for (const [start, end, block, kind] of customLatexRanges(source, includeMath)) {
    output += prose(source.slice(offset, start)) + custom(source.slice(start, end), block, kind);
    offset = end;
  }
  return output + prose(source.slice(offset));
}

const headingLevels = ['part', 'chapter', 'section', 'subsection', 'subsubsection', 'paragraph', 'subparagraph'];
const linkKinds = new Map([
  ['label', 'label'], ['ref', 'reference'], ['pageref', 'reference'], ['eqref', 'reference'], ['autoref', 'reference'],
  ['cite', 'citation'], ['citep', 'citation'], ['citet', 'citation'], ['bibitem', 'bibliography'],
]);

export function documentOutline(source) {
  const pairs = new Map();
  const stack = [];
  const commands = [];
  const tokens = new RegExp(syntax);
  // Pair delimiters once, even in a draft with many unfinished commands.
  for (let token; (token = tokens.exec(source));) {
    const [raw, boundary, environment, , , command] = token;
    if (boundary === 'begin' && literalEnvironments.has(environment)) {
      tokens.lastIndex = literalEnd(source, tokens.lastIndex, environment);
    } else if (command && (headingLevels.includes(command) || linkKinds.has(command))) {
      commands.push({ command, start: token.index, after: tokens.lastIndex });
    } else if (raw === '{' || raw === '[') {
      stack.push(token.index);
    } else if (raw === '}' || raw === ']') {
      if (raw === '}') while (source[stack.at(-1)] === '[') stack.pop();
      if (source[stack.at(-1)] === (raw === '}' ? '{' : '[')) pairs.set(stack.pop(), token.index);
    }
  }
  const headings = [];
  const links = [];
  for (const { command, start, after } of commands) {
    let open = nextArgument(source, after);
    while (source[open] === '[' && pairs.has(open)) open = nextArgument(source, pairs.get(open) + 1);
    if (source[open] !== '{' || !pairs.has(open)) continue;
    const end = pairs.get(open) + 1;
    const argument = source.slice(open + 1, end - 1);
    const level = headingLevels.indexOf(command);
    if (level >= 0) {
      headings.push({ start, end, level, name: argument.trim() || '(Untitled)' });
    } else {
      for (const key of argument.matchAll(/[^,\s][^,]*/g)) {
        const name = key[0].trimEnd();
        const keyStart = open + 1 + key.index;
        links.push({ start, end, name, keyStart, keyEnd: keyStart + name.length, kind: linkKinds.get(command), command });
      }
    }
  }
  return { headings, links };
}
