import { compareSource } from '../documents/documentDiff';

const hints = [
  [/Undefined control sequence/i, 'Check the command spelling and whether its package is loaded.'],
  [/Missing \$ inserted/i, 'Check the math delimiters and put math-only commands inside them.'],
  [/ended by \\end|no legal \\end found|File ended while scanning/i, 'Match each opening brace or environment with its closing brace or \\end.'],
  [/Missing }|Extra }|Too many }/i, 'Check the braces around this argument.'],
  [/File .+ not found/i, 'Check the file name, relative path, and whether the package is available.'],
  [/Overfull \\[hv]box/i, 'Shorten the unbreakable material or allow a break so it fits.'],
  [/Underfull \\[hv]box/i, 'Review the spacing and forced breaks near this paragraph.'],
  [/Reference .+ undefined|Citation .+ undefined/i, 'Check that the reference key exists and matches exactly.'],
];

function logEntries(log) {
  const result = [];
  const stack = [];
  let file = '';
  let pending;
  const add = (severity, message, line, column, path = file) => {
    pending = { severity, message: message.trim(), line: Number(line) || 0, column: Number(column) || 0, file: path };
    result.push(pending);
  };
  for (const text of log.split(/\r\n?|\n/)) {
    const row = text.trim();
    const located = /^(.+?\.(?:tex|ltx|sty|cls|bib|bbl|aux|cfg|def)):(\d+):(?:(\d+):)?\s*(.+)$/i.exec(row);
    if (located) {
      add(/\bwarning\b|^(?:Over|Under)full \\[hv]box/i.test(located[4]) ? 'Warning' : 'Error', located[4], located[2], located[3], located[1]);
    } else if (row.startsWith('!')) {
      add('Error', row.slice(1));
    } else if (/^(?:(?:LaTeX(?: Font)?|Package \S+|Class \S+) Warning:|(?:Over|Under)full \\[hv]box)/.test(row)) {
      add('Warning', row, /\b(?:on input line|at lines?)\s+(\d+)/.exec(row)?.[1]);
    } else if (/^l\.\d+\b/.test(row)) {
      if (pending && !pending.line) pending.line = Number(/^l\.(\d+)/.exec(row)[1]);
      pending = undefined;
    } else if (pending?.severity === 'Warning' && !pending.line && /on input line (\d+)/.test(row)) {
      pending.line = Number(/on input line (\d+)/.exec(row)[1]);
    } else if (row.startsWith('(') || row.startsWith(')') || /\(\.\/\S+\.(?:tex|sty|cls)\b/.test(row)) {
      // TeX uses parentheses to report the file it is currently reading.
      for (const token of row.matchAll(/\((?:"([^"]+\.\w+)"|([^\s()]+\.\w+))?|[)]/g)) {
        if (token[0] === ')') {
          if (stack.length) file = stack.pop();
        } else {
          stack.push(file);
          file = token[1] || token[2] || file;
        }
      }
    }
  }
  return result;
}

const linesIn = source => source.split(/\r\n?|\n/);

// PDF preparation may insert package directives. Only navigate to lines we can
// identify in the user's source; generated lines still appear in the log.
export function compilerDiagnostics(log, source, compiled = source, rootFile = 'main.tex') {
  if (typeof log !== 'string' || !log) return [];
  const entries = logEntries(log);
  if (!entries.length) return [];
  const lines = linesIn(source);
  const offsets = [0];
  for (const match of source.matchAll(/\r\n?|\n/g)) offsets.push(match.index + match[0].length);
  const same = source === compiled;
  const mapping = new Map();
  if (!same) {
    // Normalize line terminators for comparison while retaining original selection offsets.
    const normalized = linesIn(compiled);
    const diff = compareSource(lines.join('\n'), normalized.join('\n'));
    if (diff.status === 'changed') {
      for (const row of diff.rows) if (row.kind === 'context') mapping.set(row.newLine, row.oldLine);
    } else {
      for (let i = 0; i < Math.min(lines.length, normalized.length) && normalized[i] === lines[i]; i++) mapping.set(i + 1, i + 1);
      for (let a = lines.length - 1, b = normalized.length - 1; a >= 0 && b >= 0 && !mapping.has(b + 1) && lines[a] === normalized[b]; a--, b--) mapping.set(b + 1, a + 1);
    }
  }
  const seen = new Set();
  return entries.flatMap(entry => {
    const { line, file, column, message } = entry;
    const key = JSON.stringify([entry.severity, message, line, column, file]);
    if (seen.has(key)) return [];
    seen.add(key);
    const path = file.replace(/^\.\//, '');
    const ownFile = !file || path === rootFile || path === '/work/' + rootFile ||
      (rootFile === 'document.tex' && /\/texure-compile-[^/]+\/document\.tex$/.test(path));
    const mappedLine = ownFile && (same ? line : mapping.get(line));
    let range = null;
    if (mappedLine > 0 && mappedLine <= lines.length) {
      const text = lines[mappedLine - 1];
      const offset = offsets[mappedLine - 1];
      const char = column > 0 && column <= text.length + 1 ? column - 1 : null;
      range = { start: offset + (char ?? 0), end: offset + (char === null ? text.length : Math.min(char + 1, text.length)), line: mappedLine };
    }
    return [{ ...entry, range, hint: hints.find(([match]) => match.test(message))?.[1] || '' }];
  });
}
