// @vitest-environment node
import { expect, it } from 'vitest';
import fc from 'fast-check';
import { editEntry, parseBib } from '../../src/features/bibliography/bibtex';
import { bibliographyBackend, defaultBibPath, importDatabase, insertCitation, readLibrary, saveEntry } from '../../src/features/bibliography/library';

const doc = body => '\\documentclass{article}\r\n\\begin{document}\r\n' + body + '\r\n\\end{document}\r\n';
const tex = (content, path = 'main.tex') => ({ path, content });
const bib = (content, path = 'refs.bib') => ({ path, content });
const project = (...files) => ({ name: 'Notes', rootPath: 'main.tex', activePath: 'main.tex', files });
const draft = (key, rest = {}) => ({ key, type: 'misc', ...rest });
const db = String.raw`% keep @article{hidden}
@string{j = "Journal"}
@comment{the {raw} notes}
@preamble{"Unchanged" # j}
@online(Old:2026,
  DATE = {2026-12-22}, author = {A and B},
  title = "Title {With} Quotes", journal = j # " letters",
  userfield = {a,{b}, "c", @article{x}}
)
@misc{untouched, title = {Neighbor}}
`.replaceAll('\n', '\r\n');

it('updates fields and cite keys across files while preserving opaque data and scope', () => {
  const source = doc(String.raw`\\cite{Old:2026} % \cite{Old:2026}
\verb|\cite{Old:2026}| \begin{verbatim}\cite{Old:2026}\end{verbatim}
\citep[p. {1}]{Old:2026, % keep
  untouched, Old:2026} and \parencites[pre][post]{Old:2026}{untouched}
\input{chapter}
\bibliographystyle{alpha}\bibliography{refs}`);
  const chapter = String.raw`\textcite{Old:2026} and \nocite{*} and \cite{missing}\bibitem{inline}\cite{inline}`;
  const original = project(tex(source), tex(chapter, 'chapter.tex'), bib(db), { path: 'asset.png', content: new Uint8Array([0, 255]) });
  const library = readLibrary(original);
  expect(library.missing).toEqual(['missing']);
  expect(library.allCited).toBe(true);
  expect(library.citations.get('Old:2026')).toHaveLength(4);
  const entry = library.entries.get('Old:2026');
  const next = saveEntry(original, 'refs.bib', entry, { key: 'New-β', type: 'online', title: 'Revised {Title}', author: 'A and B' });
  expect(next.files[0].content).toEqual(source.replace(']{Old:2026,', ']{New-β,').replace('untouched, Old:2026}', 'untouched, New-β}').replace('[post]{Old:2026}', '[post]{New-β}'));
  expect(next.files[1].content).toBe(chapter.replace('Old:2026', 'New-β'));
  expect(next.files[2].content).toBe(db.replace('@online(Old:2026', '@online(New-β').replace('"Title {With} Quotes"', '{Revised {Title}}'));
  expect(next.files[3]).toBe(original.files[3]);
  expect(readLibrary(next).citations.get('New-β')).toHaveLength(4);
  expect(() => saveEntry(next, 'refs.bib', entry, draft('other'))).toThrow(/changed/);
  const deleted = saveEntry(next, 'refs.bib', readLibrary(next).entries.get('New-β'), null);
  expect(readLibrary(deleted).missing).toContain('New-β');
  expect(deleted.files[0]).toBe(next.files[0]);
});

it('validates the whole import and edits before touching original bytes', () => {
  const base = project(tex(doc('Hello')), bib(db));
  for (const text of ['', 'not a database', '@book{broken, title = {x}', '@book{k, title}', '@string{bad}', '@misc{x, t="x"', '@book{a,x={b},x=2}',
    '@book{fresh}\n@book{untouched}', '@book{repeat}\n@book{repeat}']) expect(() => importDatabase(base, 'refs.bib', text)).toThrow();
  for (const title of ['a}', '}{', '},evil={x', '}}\n@book{injected, x={foo']) {
    expect(() => saveEntry(base, 'refs.bib', null, draft('new', { title }))).toThrow();
  }
  for (const key of ['*', '', 'a,b', 'a}\\evil', 'white space']) expect(() => saveEntry(base, 'refs.bib', null, draft(key))).toThrow();
  expect(() => saveEntry(base, 'refs.bib', null, draft('untouched'))).toThrow(/already exists/);
  expect(() => saveEntry(base, 'refs.bib', null, { key: 'a', type: 'comment' })).toThrow();
  expect(() => readLibrary(project(tex(doc('')), bib(db), bib('@book{untouched}', 'copy.bib')))).toThrow(/Duplicate/);
  expect(base.files[1].content).toBe(db);
  expect(parseBib('@comment plain text\n@preamble("ok")\n@string(MARCH = "Mar" # "ch")').directives).toBe(3);
});

it('wires root-relative resources once, uses the caret, and preserves BibLaTeX declarations', () => {
  const rootPath = 'article/main.tex';
  const root = doc('% \\bibliographystyle{ignored}\r\n\\input{body}');
  const body = 'one TARGET two';
  const p = { ...project(tex(root, rootPath), tex(body, 'article/body.tex'), tex(doc('\\bibliography{wrong}'), 'other.tex')), rootPath, activePath: 'article/body.tex' };
  expect(defaultBibPath(p)).toBe('article/references.bib');
  const imported = importDatabase(p, 'data/refs.bib', db);
  expect(imported.files[0].content).toBe(root.replace('\\end{document}', '\r\n\\bibliographystyle{plain}\r\n\\bibliography{../data/refs}\r\n\\end{document}'));
  const selection = { path: p.activePath, source: body, start: 4, end: 10 };
  const result = insertCitation(imported, selection, 'untouched');
  expect(result.project.files[1].content).toBe('one \\cite{untouched} two');
  expect(result.caret).toBe('one \\cite{untouched}'.length);
  expect(result.project.files[0]).toBe(imported.files[0]);
  expect(() => insertCitation(result.project, selection, 'untouched')).toThrow(/source changed/);
  const biblatex = project(tex('\\usepackage[backend=biber]{biblatex}\n' + doc('here')));
  const importedBiber = importDatabase(biblatex, 'refs.bib', db);
  expect(importedBiber.files[0].content).toContain('\\addbibresource{refs.bib}');
  expect(importedBiber.files[0].content).toContain('\\printbibliography');
  expect(() => bibliographyBackend(importedBiber.files, 'main.tex')).toThrow(/Biber/);
  expect(bibliographyBackend(imported.files, rootPath)).toBe(true);
  expect(bibliographyBackend(p.files, rootPath)).toBe(false);
  const empty = { ...project(), activePath: null, rootPath: null };
  expect(saveEntry(empty, defaultBibPath(empty), null, draft('a'))).toMatchObject({ activePath: 'references.bib', rootPath: null });
});

it('appends to an existing style and database list, resolving missing entries without duplicate directives', () => {
  const p = project(tex(doc('\\cite{x}\\bibliographystyle{alpha}\\bibliography{old}')), bib('@misc{other}', 'old.bib'));
  const next = saveEntry(p, 'refs.bib', null, draft('x', { year: '2025' }));
  expect(next.files[0].content).toBe(p.files[0].content.replace('bibliography{old}', 'bibliography{old,refs}'));
  expect(readLibrary(next).missing).toEqual([]);
  const b = importDatabase(next, 'refs.bib', '@collection{y, editor={One}, date={2023}}');
  expect(b.files[0]).toBe(next.files[0]);
});

it('exhausts two-key create, edit, remove and cite operations against an independent set model', () => {
  function walk(p, keys, cited, depth) {
    const lib = readLibrary(p);
    expect([...lib.entries.keys()].sort()).toEqual([...keys].sort());
    expect([...lib.citations.keys()].sort()).toEqual([...new Set(cited)].sort());
    expect(lib.missing.sort()).toEqual([...new Set(cited.filter(key => !keys.includes(key)))].sort());
    if (!depth) return;
    for (const key of ['a', 'b']) {
      if (!keys.includes(key)) { walk(saveEntry(p, 'refs.bib', null, draft(key)), [...keys, key], cited, depth - 1); continue; }
      const entry = lib.entries.get(key);
      walk(saveEntry(p, 'refs.bib', entry, null), keys.filter(k => k !== key), cited, depth - 1);
      const other = key === 'a' ? 'b' : 'a';
      if (!keys.includes(other)) walk(saveEntry(p, 'refs.bib', entry, draft(other)), keys.map(k => k === key ? other : k), cited.map(k => k === key ? other : k), depth - 1);
      const source = p.files[0].content;
      walk(insertCitation(p, { path: 'main.tex', source, start: 0, end: 0 }, key).project, keys, [...cited, key], depth - 1);
    }
  }
  walk(project(tex(doc('Text'))), [], [], 5);
});

it('fuzzes lossless field edits, malformed tails and Unicode keys with a fixed seed', () => {
  const atom = fc.constantFrom('abc', 'β', '😀', ' ', '{x}', '\\"o', ', ', '#', '%', '2026');
  const text = fc.array(atom, { maxLength: 15 }).map(parts => parts.join(''));
  fc.assert(fc.property(text, text, fc.boolean(), fc.constantFrom('book', 'dataset', 'online'), (a, b, parens, type) => {
    const raw = '@' + type + (parens ? '(' : '{') + 'k:β,\r\n' + 'title = {' + a + '},\r\ncustom = macro # "ABC",' + (parens ? ')' : '}');
    const entry = parseBib(raw).entries[0];
    expect(editEntry(entry, { type, key: 'k:β', title: a })).toBe(raw);
    const edited = editEntry(entry, { type, key: 'new', title: b });
    expect(edited).toBe(raw.replace('k:β', 'new').replace('title = {' + a + '}', () => 'title = {' + b + '}'));
    expect(() => parseBib(raw + '\n@misc{z, title = {')).toThrow();
  }), { seed: 22122026, numRuns: 500 });
});

it('indexes thousands of records, preserves concatenated unknown fields, and filters comments', () => {
  const input = Array.from({ length: 4000 }, (_, n) => '@misc{k' + n + ', title="T", unknown=m # {X}}').join('\n');
  const p = project(tex(doc('\\cite{k3999}')), bib(input));
  const index = readLibrary(p);
  expect(index.entries.size).toBe(4000);
  const next = saveEntry(p, 'refs.bib', index.entries.get('k3999'), draft('last', { title: 'T' }));
  expect(next.files[1].content).toBe(input.replace('k3999', 'last'));
});

it('renames literal relationship fields in other databases and leaves macro expressions untouched', () => {
  const p = project(tex(doc('\\cite{parent}')), bib('@misc{parent}'), bib('@inbook{x, crossref={parent}, related="other, parent", note={parent}}\n@book{y, xdata=parent # "X"}', 'children.bib'));
  const next = saveEntry(p, 'refs.bib', readLibrary(p).entries.get('parent'), draft('p'));
  expect(next.files[2].content).toBe('@inbook{x, crossref={p}, related="other, p", note={parent}}\n@book{y, xdata=parent # "X"}');
  expect(parseBib('Contact me@example.com\n' + db).entries).toHaveLength(2);
});

it('places the caret after a repeated citation when both preamble and body declarations are inserted', () => {
  const source = '\\usepackage{biblatex}\n' + doc('Earlier \\cite{k}; HERE after');
  const p = project(tex(source), bib('@online{k}'));
  const start = source.indexOf('HERE');
  const { project: next, caret } = insertCitation(p, { path: 'main.tex', source, start, end: start + 4 }, 'k');
  expect(next.files[0].content.slice(caret - 8, caret + 6)).toBe('\\cite{k} after');
  expect(next.files[0].content).toContain('\\addbibresource{refs.bib}');
  expect(next.files[0].content).toContain('\\printbibliography');
});
