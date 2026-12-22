// Source spans let edits retain comments, macros, delimiters and fields the form does not display.
export const validCitationKey = key => typeof key === 'string' && /^[^\s\p{Cc},{}()%"#=\\]+$/u.test(key) && key !== '*';
const trivia = /(?:\s+|%[^\r\n]*)*/y;
const identifier = /[^\s\p{Cc},{}()%"#=\\]+/uy;
const entryHead = /%[^\r\n]*|@([\w-]+)/g;

export function parseBib(source) {
  const entries = [];
  let directives = 0;
  let pos = 0;
  const fail = message => {
    const line = source.slice(0, pos).split(/\r\n?|\n/).length;
    throw new Error(`Line ${line}: ${message}`);
  };
  const skip = () => { trivia.lastIndex = pos; trivia.exec(source); pos = trivia.lastIndex; };
  const word = () => {
    identifier.lastIndex = pos;
    const match = identifier.exec(source);
    if (!match) fail('Expected a name or value.');
    pos = identifier.lastIndex;
    return match[0];
  };
  const take = expected => {
    skip();
    if (source[pos] !== expected) fail(`Expected ${expected}.`);
    pos++;
  };
  const group = () => {
    const open = source[pos++];
    const close = open === '(' ? ')' : open === '"' ? '"' : '}';
    let depth = 0;
    while (pos < source.length) {
      const c = source[pos++];
      if (c === '\\') { pos = Math.min(pos + 1, source.length); continue; }
      if (c === close && !depth) return;
      if (c === '{' || (open === '(' && c === '(')) depth++;
      if ((c === '}' || (open === '(' && c === ')')) && depth) depth--;
    }
    fail(`Unclosed ${open}.`);
  };
  const value = () => {
    const start = pos;
    let end;
    let atoms = 0;
    do {
      if (atoms) { pos++; skip(); }
      if (source[pos] === '{' || source[pos] === '"') group();
      else word();
      end = pos;
      atoms++;
      skip();
    } while (source[pos] === '#');
    const raw = source.slice(start, end);
    const wrapped = atoms === 1 && (raw[0] === '{' || raw[0] === '"');
    return { start, end, text: wrapped ? raw.slice(1, -1) : raw, wrapped };
  };

  const heads = new RegExp(entryHead);
  for (let match; (match = heads.exec(source));) {
    if (!match[1]) continue;
    const type = match[1];
    pos = heads.lastIndex;
    skip();
    const open = source[pos];
    if (open !== '{' && open !== '(' && /[\w.+-]/.test(source[match.index - 1] || '')) continue;
    if (type.toLowerCase() === 'comment') {
      if (open === '{' || open === '(') group();
      else {
        const lineEnd = source.slice(heads.lastIndex).search(/[\r\n]/);
        pos = lineEnd < 0 ? source.length : heads.lastIndex + lineEnd;
      }
      directives++;
    } else {
      if (open !== '{' && open !== '(') fail(`Expected { or ( after @${type}.`);
      pos++;
      const close = open === '{' ? '}' : ')';
      skip();
      if (['string', 'preamble'].includes(type.toLowerCase())) {
        if (type.toLowerCase() === 'string') { word(); take('='); skip(); }
        value();
        if (source[pos] === ',') pos++;
        take(close);
        directives++;
      } else {
        const keyStart = pos;
        const key = word();
        if (!validCitationKey(key)) fail('Invalid citation key.');
        const fields = new Map();
        skip();
        while (source[pos] !== close) {
          take(',');
          skip();
          if (source[pos] === close) break;
          const name = word().toLowerCase();
          if (fields.has(name)) fail(`Duplicate field "${name}" in ${key}.`);
          take('=');
          skip();
          fields.set(name, value());
        }
        pos++;
        entries.push({ type, key, fields, start: match.index, end: pos, keyStart, raw: source.slice(match.index, pos) });
      }
    }
    heads.lastIndex = pos;
  }
  return { entries, directives };
}

export function editEntry(entry, draft) {
  if (!validCitationKey(draft.key)) throw new Error('Enter a citation key without spaces or BibTeX delimiters.');
  if (!/^[a-z][\w-]*$/i.test(draft.type) || /^(comment|string|preamble)$/i.test(draft.type)) throw new Error('Enter a bibliography entry type, such as article or book.');
  const original = entry?.raw ?? `@${draft.type}{${draft.key},\n}`;
  const current = parseBib(original).entries[0];
  const edits = [
    [1, 1 + current.type.length, draft.type],
    [current.keyStart, current.keyStart + current.key.length, draft.key],
  ];
  const added = [];
  for (const name of ['title', 'author', 'year']) {
    const field = current.fields.get(name);
    const text = draft[name] ?? '';
    if (text === (field?.text ?? '')) continue;
    const wrapped = '{' + text + '}';
    const check = parseBib('@misc{k,v=' + wrapped + '}').entries;
    if (check.length !== 1 || check[0].raw !== '@misc{k,v=' + wrapped + '}' ||
        check[0].fields.size !== 1 || check[0].fields.get('v').text !== text) throw new Error(`Check the braces in ${name}.`);
    if (field) edits.push([field.start, field.end, wrapped]);
    else added.push(`  ${name} = ${wrapped}`);
  }
  if (added.length) {
    const afterKey = current.keyStart + current.key.length;
    edits.push([afterKey, afterKey, ',\n' + added.join(',\n')]);
  }
  let result = original;
  for (const [start, end, text] of edits.sort((a, b) => b[0] - a[0])) result = result.slice(0, start) + text + result.slice(end);
  return result;
}
