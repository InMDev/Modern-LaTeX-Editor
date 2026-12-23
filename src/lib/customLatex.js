import { paragraphGroupAt } from './paragraphFormat';

// Commands and environments interpreted by the visual renderer, including its layout primitives.
const bracedCommands = new Set((
  'section subsection subsubsection paragraph textbf textit textmd textup underline texttt textrm textsf justify'
).split(' '));
const sizeCommands = new Set('tiny scriptsize footnotesize small normalsize large Large LARGE huge Huge'.split(' '));
const visualCommands = new Set([...bracedCommands, ...sizeCommands, ...(
  'fontsize selectfont ' +
  'textcolor colorbox href includegraphics hspace vspace newpage clearpage item par ' +
  'leftskip advance relax parindent dimexpr linewidth textbackslash textasciicircum textasciitilde'
).split(' ')]);
const visualEnvironments = new Set(['quote', 'quotation', 'flushleft', 'center', 'flushright', 'justify', 'itemize', 'enumerate']);
// Braces after these belong to the command, up to this many arguments. The URL of \href is consumed before its label.
const argumentCount = new Map([...bracedCommands, 'href', 'textbackslash', 'textasciicircum', 'textasciitilde'].map(command => [command, 1])
  .concat([['includegraphics', 1], ['fontsize', 2], ['textcolor', 2], ['colorbox', 2]]));
// Groups that the converter draws. It leaves any other bare group, such as {\bfseries text}, to a source field.
const drawnGroup = /\{(?:\\fontsize\{\s*\d*\.?\d+\s*(?:pt)?\s*\}\{[^{}]*\}\\selectfont(?![A-Za-z@])|(\\leftskip\s*=|\\advance\\leftskip\s+by)[^{}]+?\\relax(?![A-Za-z@]))/iy;
// Older drafts can hold commands with a doubled backslash, which the converter still reads.
const doubledCommand = /\\\\[A-Za-z@]+\*?(?:\{[^{}]*\}|\[[^\]]*\])*$/;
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
// Inside a heading, a note needs \protect.
const FOOTNOTE_HEAD = /(?:\\protect\s*)?\\footnote\s*(?:\[(\d+)\]\s*)?\{/y;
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
// A blank line ends the paragraph, so no argument comes after it.
const gap = /[ \t]*(?:(?:\r\n?|\n)[ \t]*)?(?:%[^\r\n]*(?:\r\n?|\n)[ \t]*)*/y;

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

// Resolve only file arguments. Examples in comments and literal environments stay untouched.
export function* embeddedImageReferences(source) {
  const tokens = new RegExp(syntax);
  for (let token; (token = tokens.exec(source));) {
    const [, boundary, environment, , , command] = token;
    if (boundary === 'begin' && literalEnvironments.has(environment)) {
      tokens.lastIndex = literalEnd(source, tokens.lastIndex, environment);
    } else if (command === 'includegraphics') {
      let open = nextArgument(source, tokens.lastIndex);
      if (source[open] === '[') open = nextArgument(source, argumentEnd(source, open));
      if (source[open] !== '{') continue;
      const end = argumentEnd(source, open);
      const id = /^texure-image:([\w-]+)$/.exec(source.slice(open + 1, end - 1))?.[1];
      if (id && source[end - 1] === '}') yield { start: open + 1, end: end - 1, id };
      tokens.lastIndex = end;
    }
  }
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

export const isColumnCount = (value) => /^(?:[2-9]|1[0-9]|20)$/.test(value);
// Consecutive comment lines, and the line ending that they swallow. A blank line after them still ends the paragraph.
const commentLines = /%[^\r\n]*(?:(?:\r\n?|\n)[ \t]*%[^\r\n]*)*(?:(?:\r\n?|\n)(?![ \t]*(?:[\r\n]|$)))?/y;
const columnHeader = /\s*\{[ \t]*([0-9]+)[ \t]*\}/y;

const plainArgument = /\{[^{}]*\}/y;
const plainLength = /\{[^{}%]*\}/y;
// The closing brace of every group, found in one pass so that a draft with many unfinished groups stays fast.
function bracePairs(source, spans) {
  const pairs = new Map();
  const open = [];
  for (let k = 0; k < source.length; k++) {
    const span = codeSpanAt(spans, k);
    if (span) k = span[1] - 1;
    else if (source[k] === '\\') k++;
    else if (source[k] === '{') open.push(k);
    else if (source[k] === '}' && open.length) pairs.set(open.pop(), k);
  }
  return pairs;
}

// Ordinary control words with arguments and named environments. Only column regions
// need comment ranges, to keep commented delimiters and their line endings literal.
function* scanRanges(source, columnSyntax, includeMath, comments) {
  const tokens = new RegExp(syntax);
  let mathClose = '';
  let mathStart = 0;
  let spans;
  let groups;
  const argumentAt = new Set();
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
    if (raw === '{') {
      const found = paragraphGroupAt(source, tag.index, (open) => findScopedGroupEnd(source, open, spans ??= findCodeSpans(source)));
      if (!found || codeSpanAt(spans, found.tail)) {
        if (!comments || argumentAt.has(tag.index) || doubledCommand.test(source.slice(Math.max(0, tag.index - 80), tag.index))) continue;
        groups ??= bracePairs(source, spans ??= findCodeSpans(source));
        const close = groups.get(tag.index);
        if (close === undefined) continue;
        drawnGroup.lastIndex = tag.index;
        const drawn = drawnGroup.exec(source);
        if (drawn && (!drawn[1] || /\\par\s*$/.test(source.slice(drawnGroup.lastIndex, close)))) continue;
        tokens.lastIndex = close + 1;
        yield [tag.index, close + 1, false];
        continue;
      }
      // Scan the body by itself, so unfinished LaTeX in it cannot consume the end of the group.
      const inner = [...scanRanges(source.slice(found.body, found.tail).trimEnd(), columnSyntax, includeMath, comments)];
      let columns = 0;
      if (inner.some(([, , , kind]) => (kind === 'begin' ? ++columns : kind === 'end' ? --columns : 0) < 0) || columns) continue;
      yield [tag.index, found.body, false, 'paragraph-open', found.group];
      for (const [from, to, ...rest] of inner) yield [from + found.body, to + found.body, ...rest];
      yield [found.tail, found.end, false, 'paragraph-close'];
      tokens.lastIndex = found.end;
      continue;
    }
    if (comments && raw.startsWith('%')) {
      commentLines.lastIndex = tag.index;
      commentLines.exec(source);
      tokens.lastIndex = commentLines.lastIndex;
      yield [tag.index, tokens.lastIndex, false, 'comment'];
      continue;
    }
    if (columnSyntax && raw.startsWith('%')) {
      if (source[tokens.lastIndex] === '\r') tokens.lastIndex++;
      if (source[tokens.lastIndex] === '\n') tokens.lastIndex++;
      yield [tag.index, tokens.lastIndex, false, 'comment'];
      continue;
    }
    if (environment) {
      const standard = raw === `\\${boundary}{${environment}}`;
      if (columnSyntax && environment === 'document' && boundary === 'end' && standard) {
        yield [tag.index, tokens.lastIndex, true, 'document-end'];
        continue;
      }
      if (environment === 'multicols') {
        let count;
        if (standard && boundary === 'begin') {
          columnHeader.lastIndex = tokens.lastIndex;
          const header = columnHeader.exec(source);
          if (header && isColumnCount(header[1]) && source[nextArgument(source, columnHeader.lastIndex)] !== '[') {
            tokens.lastIndex = columnHeader.lastIndex;
            count = header[1];
          }
        }
        yield [tag.index, tokens.lastIndex, true, boundary, count];
        continue;
      }
      if ((standard && visualEnvironments.has(environment)) || environment === 'document') continue;
      if (boundary === 'begin') {
        tokens.lastIndex = literalEnvironments.has(environment)
          ? literalEnd(source, tokens.lastIndex, environment)
          : environmentEnd(source, tokens.lastIndex, environment);
        if (standard && ['minted', 'lstlisting', 'verbatim'].includes(environment)) continue;
      }
      if (standard && boundary === 'begin' && environment === 'tikzpicture') {
        yield [tag.index, tokens.lastIndex, true, 'tikz'];
      } else {
        yield [tag.index, tokens.lastIndex, true];
      }
    } else if (verbDelimiter) {
      yield [tag.index, tokens.lastIndex, false];
    } else if (command) {
      if ((command === 'footnote' || command === 'protect') && !star) {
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
      let drawn = visualCommands.has(command) && !star;
      // The URL and image options are opaque; the link label is still ordinary visual prose.
      if (command === 'href' || command === 'url' || command === 'includegraphics') {
        if (command === 'includegraphics' && source[tokens.lastIndex] === '[') tokens.lastIndex = argumentEnd(source, tokens.lastIndex);
        if (source[tokens.lastIndex] === '{') {
          const close = source.indexOf('}', tokens.lastIndex + 1);
          tokens.lastIndex = close < 0 ? source.length : close + 1;
        }
      } else if (command === 'hspace' || command === 'vspace') {
        // The converter draws \hspace{1in} and \hspace*{1in}. Any other form, such as \vspace{\stretch{1}}, gets a source field.
        plainLength.lastIndex = tokens.lastIndex;
        drawn = plainLength.test(source);
        if (drawn) tokens.lastIndex = plainLength.lastIndex;
      }
      const supportedArguments = !bracedCommands.has(command) || source[nextArgument(source, tokens.lastIndex)] === '{';
      // The converter reads a size only up to the end of its line, after a space.
      const drawnSize = !comments || !sizeCommands.has(command) || /\s/.test(source[tokens.lastIndex] ?? ' ');
      if (drawn && supportedArguments && drawnSize) {
        let open = nextArgument(source, tokens.lastIndex);
        for (let left = source[tokens.lastIndex - 1] === '}' && command !== 'href' ? 0 : argumentCount.get(command) ?? 0; left; left--) {
          if (source[open] === '[') open = nextArgument(source, argumentEnd(source, open));
          if (source[open] !== '{') break;
          argumentAt.add(open);
          if (left > 1) {
            plainArgument.lastIndex = open;
            if (!plainArgument.test(source)) break;
            open = nextArgument(source, plainArgument.lastIndex);
          }
        }
        continue;
      }
    }
    const symbol = raw.length === 2 && raw.startsWith('\\') && !'\\{}$&#%_'.includes(raw[1]);
    if (command || symbol) {
      let end = tokens.lastIndex;
      for (let open = nextArgument(source, end); source[open] === '{' || source[open] === '['; open = nextArgument(source, end)) {
        // The editor writes a formatted piece of text as a group of its own, which is no argument.
        drawnGroup.lastIndex = open;
        if (drawnGroup.test(source)) break;
        end = argumentEnd(source, open);
      }
      tokens.lastIndex = end;
      yield [tag.index, end, false];
    }
  }
  if (mathClose) yield [mathStart, source.length, false];
}

// Match column delimiters only after the scanner has isolated commands, literal examples and comments.
export function* customLatexRanges(source, includeMath = false, comments = false) {
  if (!source.includes('multicols')) { yield* scanRanges(source, false, includeMath, comments); return; }
  const ranges = [...scanRanges(source, true, includeMath, comments)];
  const open = [];
  const pairs = new Map();
  for (const [i, range] of ranges.entries()) {
    if (range[3] === 'begin') open.push(i);
    if (range[3] === 'end' && open.length) pairs.set(open.pop(), i);
    // An unfinished column section cannot consume the document's own closing delimiter.
    if (range[3] === 'document-end') while (open.length) pairs.set(open.pop(), i);
  }
  let depth = 0;
  for (let i = 0; i < ranges.length; i++) {
    const [from, to, block, kind, count] = ranges[i];
    if (kind === 'document-end') continue;
    if (kind === 'begin') {
      const close = pairs.get(i);
      const ending = ranges[close];
      if (!count || !ending || source.slice(ending[0], ending[1]) !== '\\end{multicols}') {
        const limit = ending?.[3] === 'document-end' ? ending[0] : ending?.[1] ?? source.length;
        yield [from, limit, true];
        i = close ?? ranges.length;
        continue;
      }
      depth++;
      yield [from, to, true, 'columns-open', count];
    } else if (kind === 'end') {
      if (depth) { depth--; yield [from, to, true, 'columns-close']; }
      else yield [from, to, true];
    } else if (kind === 'comment') {
      if (comments) yield ranges[i];
      else if (depth) yield [from, to, false];
    } else if (depth && !block && source.slice(from, to) === '\\columnbreak') {
      yield [from, to, true, 'column-break'];
    } else {
      yield ranges[i];
    }
  }
}

export function mapCustomLatex(source, prose, custom, { includeMath = false, comments = false, renderColumns } = {}) {
  let output = '';
  let offset = 0;
  const columns = [];
  for (const [start, end, block, kind, detail] of customLatexRanges(source, includeMath, comments)) {
    output += prose(source.slice(offset, start));
    if (renderColumns && kind === 'columns-open') {
      columns.push({ before: output, count: detail, start });
      output = '';
    } else if (renderColumns && kind === 'columns-close') {
      const section = columns.pop();
      output = section.before + renderColumns(output, section.count, source.slice(section.start, end));
    } else {
      output += custom(source.slice(start, end), block, kind, start, detail);
    }
    offset = end;
  }
  return output + prose(source.slice(offset));
}

const headingLevels = ['part', 'chapter', 'section', 'subsection', 'subsubsection', 'paragraph', 'subparagraph'];
const linkKinds = new Map([
  ['label', 'label'], ['ref', 'reference'], ['pageref', 'reference'], ['eqref', 'reference'], ['autoref', 'reference'],
  ['bibitem', 'bibliography'],
  ...('cite Cite citep Citet Citep citet citealp citealt citeauthor Citeauthor citeyear citeyearpar ' +
    'nocite autocite Autocite parencite Parencite textcite Textcite footcite footfullcite fullcite supercite smartcite ' +
    'cites Cites parencites Parencites textcites Textcites autocites Autocites footcites smartcites')
    .split(' ').map(command => [command, 'citation']),
]);

const bibCommands = new Set(['bibliography', 'bibliographystyle', 'addbibresource', 'printbibliography', 'usepackage', 'RequirePackage', 'input', 'include', 'subfile']);

export function documentOutline(source, withBibliography = false) {
  const directives = [];
  const pairs = new Map();
  const stack = [];
  const commands = [];
  const tokens = new RegExp(syntax);
  // Pair delimiters once, even in a draft with many unfinished commands.
  for (let token; (token = tokens.exec(source));) {
    const [raw, boundary, environment, , , command] = token;
    if (boundary === 'begin' && literalEnvironments.has(environment)) {
      tokens.lastIndex = literalEnd(source, tokens.lastIndex, environment);
    } else if (withBibliography && boundary && environment === 'document') {
      directives.push({ command: boundary, start: token.index, end: tokens.lastIndex });
    } else if (withBibliography && command === 'printbibliography') {
      directives.push({ command, start: token.index, end: tokens.lastIndex });
    } else if (command && (headingLevels.includes(command) || linkKinds.has(command) || (withBibliography && bibCommands.has(command)))) {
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
    do {
      while (source[open] === '[' && pairs.has(open)) open = nextArgument(source, pairs.get(open) + 1);
      if (source[open] !== '{' || !pairs.has(open)) break;
      const end = pairs.get(open) + 1;
      const argument = source.slice(open + 1, end - 1);
      const level = headingLevels.indexOf(command);
      if (bibCommands.has(command)) {
        directives.push({ command, start, end, argument });
      } else if (level >= 0) {
        headings.push({ start, end, level, name: argument.trim() || '(Untitled)' });
      } else {
        // Keep original offsets for citation lists with comments between keys.
        const keys = argument.replace(/%[^\r\n]*/g, comment => ' '.repeat(comment.length));
        for (const key of keys.matchAll(/[^,\s][^,]*/g)) {
          const name = key[0].trimEnd();
          const keyStart = open + 1 + key.index;
          links.push({ start, end, name, keyStart, keyEnd: keyStart + name.length, kind: linkKinds.get(command), command });
        }
      }
      open = nextArgument(source, end);
    } while (linkKinds.get(command) === 'citation' && command.toLowerCase().endsWith('cites'));
  }
  return withBibliography ? { headings, links, directives } : { headings, links };
}
