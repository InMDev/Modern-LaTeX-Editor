// @vitest-environment node
import { describe, expect, it } from 'vitest';
import fc from 'fast-check';
import { createProject } from '../../src/features/projects/project';
import { projectBuild } from '../../src/features/projects/projectBuild';

const SEED = Number(process.env.TEXURE_FUZZ_SEED || 22122026);
const RUNS = Number(process.env.TEXURE_FUZZ_RUNS || 400);
const run = (property, numRuns = RUNS) => fc.assert(property, { seed: SEED, numRuns });

const WANTED = ['listings', 'minted', 'tikz', 'multicol'];
const code = fc.constantFrom('x = {1}', '% not a comment', '\\usepackage{minted}', '\\begin{document}', '\\end{document}', '\\textcolor{transparent}{kept}',
  '\\mintinline{py}{a_b}', '  indented', '', '\\begin{tikzpicture}', '\\begin{multicols}{2}', '#$&_^~', '\\textcolor{#ff0000}{kept}');
const codeBody = fc.array(code, { minLength: 1, maxLength: 5 }).map(lines => lines.join('\n') + '\nend');
// Every block states on its own which package it needs.
const literal = (environment, needs, options = ['']) => fc.record({ body: codeBody, options: fc.constantFrom(...options) }).map(({ body, options }) => ({
  source: '\\begin{' + environment + '}' + options + '\n' + body + '\n\\end{' + environment + '}', needs,
}));
const block = {
  prose: fc.constantFrom('Plain words.', '\\section{Title}', 'Costs 5\\% or \\$3.', '$a_1 < b$ is math.', '\\verb|\\begin{tikzpicture}| is shown.',
    '\\textbf{Bold} text', 'Umlaut \u00fc and \u56f3.', '\\begin{itemize}\n\\item One\n\\end{itemize}', 'A line\\\\tikz').map(source => ({ source, needs: null })),
  comment: fc.constantFrom('% \\begin{tikzpicture}', '% \\begin{multicols}{2}', '% \\usepackage{listings}', '% tikzpicture and multicols',
    '% \\begin{minted}{python}\n% x = 1\n% \\end{minted}').map(source => ({ source, needs: null })),
  verbatim: literal('verbatim', null),
  listing: literal('lstlisting', 'listings', ['', '[language=Python]', '[caption={A, b}]', '[language={}]']),
  minted: literal('minted', 'minted', ['{python}', '[linenos]{rust}', '{text}']),
  inline: fc.constant({ source: 'See \\mintinline{python}|x| here.', needs: 'minted' }),
  tikz: fc.constantFrom('\\begin{tikzpicture}\n\\draw (0,0) -- (1,1); % \\begin{lstlisting\n\\end{tikzpicture}', '\\begin{figure}\n\\begin{tikzpicture}\\node {A};\\end{tikzpicture}\n\\end{figure}',
    '\\resizebox{5cm}{!}{\\begin{tikzpicture}\\node {A};\\end{tikzpicture}}', 'Inline \\tikz \\draw (0,0);').map(source => ({ source, needs: 'tikz' })),
  columns: fc.constantFrom('\\begin{multicols}{2}\nLeft\n\nRight\n\\end{multicols}', '\\begin{multicols}{2}[Heading]\nA\n\\end{multicols}', '\\begin{multicols*}{2}\nA\n\\end{multicols*}')
    .map(source => ({ source, needs: 'multicol' })),
};
const plain = fc.oneof(block.prose, block.comment, block.verbatim);
const special = fc.oneof(block.listing, block.minted, block.inline, block.tikz, block.columns);
const blocks = fc.array(fc.oneof({ weight: 2, arbitrary: plain }, { weight: 3, arbitrary: special }), { minLength: 1, maxLength: 5 });
const text = parts => parts.map(part => part.source).join('\n\n') + '\n';
const needsOf = (...lists) => new Set(lists.flat().map(part => part.needs).filter(Boolean));
const folder = fc.constantFrom('', 'paper/', 'My Thesis/v 2/', '\u56f3/\u00fc/');
const plainName = fc.constantFrom('main.tex', 'my thesis.tex', '\u00dcbung.tex', 'v1.2 (final).tex');
const oddName = fc.constantFrom('ROOT.TEX', 'a.tex.tex', '-dash.tex', '100%.tex', 'a~b.tex', '&a.tex', '.a.tex', '|a.tex', 'a  b.tex', '"a".tex', '#1.tex', '$x$.tex');
const assets = fc.uint8Array({ maxLength: 40 }).map(bytes => new Uint8Array([0, ...bytes]));
const copy = project => ({ ...project, files: project.files.map(({ path, content }) => ({ path, content: typeof content === 'string' ? content : content.slice() })) });
const requested = start => new Set(Array.from(start.matchAll(/\\RequirePackage\{(\w+)\}/g), match => match[1]));
const contentOf = (build, path) => build.files.find(file => file.path === path)?.content;

describe('project build', () => {
  it('gives LaTeX every file as written and asks for what the read text uses, on the first line of the root', async () => {
    const seen = new Set();
    const projects = fc.record({
      folder, name: fc.oneof(plainName, oddName), root: blocks, chapters: fc.array(blocks, { minLength: 1, maxLength: 3 }), unused: blocks,
      chapterName: fc.constantFrom('one', 'parts/one', 'my chapter', 'k\u00e4se/eins'), command: fc.constantFrom('input', 'include', 'subfile'),
      nested: fc.boolean(), eol: fc.constantFrom('\n', '\r\n'), asset: assets, own: fc.boolean(),
    });
    await run(fc.asyncProperty(projects, async ({ folder, name, root, chapters, unused, chapterName, command, nested, eol, asset, own }) => {
      const write = text => text.replace(/\n/g, eol);
      const names = chapters.map((_, i) => chapterName + (i || ''));
      const load = name => '\\' + command + '{' + name + '}\n';
      const files = [
        { path: folder + name, content: write('\\documentclass{article}\n\\usepackage{house}\n\\begin{document}\n' + text(root) + (nested ? load(names[0]) : names.map(load).join('')) + '\\end{document}\n') },
        ...names.map((name, i) => ({ path: folder + name + '.tex', content: write(text(chapters[i]) + (nested && names[i + 1] ? load(names[i + 1]) : '')) })),
        { path: folder + 'house.sty', content: write('% \\RequirePackage{minted}\n\\RequirePackage{deep}\n') },
        { path: folder + 'draft.tex', content: write(text(unused)) },
        { path: folder + 'data.bin', content: asset }, { path: 'notes.txt', content: '\\begin{tikzpicture}' },
        ...(own ? [{ path: folder + 'minted.sty', content: '\\ProvidesPackage{minted}' }] : []),
      ];
      const project = createProject('Book', files, folder + name);
      const stored = copy(project);
      const build = await projectBuild(project);
      expect(project).toEqual(stored);
      for (const file of files.slice(1)) expect(contentOf(build, file.path)).toBe(file.content);
      const main = contentOf(build, build.mainPath);
      expect(main.endsWith(files[0].content)).toBe(true);
      const start = main.slice(0, main.length - files[0].content.length);
      expect(start).not.toMatch(/[\r\n%]/);
      const needed = needsOf(root, ...chapters);
      expect(requested(start)).toEqual(needed);
      needed.forEach(name => seen.add(name));
      const added = build.files.filter(file => !files.some(({ path }) => path === file.path)).map(file => file.path);
      const usesMinted = needsOf(root, unused, ...chapters).has('minted');
      expect(added.filter(path => path !== build.mainPath)).toEqual(usesMinted && !own ? [folder + 'minted.sty'] : []);
      expect(build.mainPath.startsWith(folder)).toBe(true);
    }));
    expect([...seen].sort()).toEqual([...WANTED].sort());
  });

  it('hands a project that needs no help to the compiler byte for byte', async () => {
    let bytes = 0;
    const parts = fc.array(plain, { minLength: 1, maxLength: 6 }).map(list => list.map(part => part.source).join('\n\n'));
    await run(fc.asyncProperty(folder, plainName, parts, parts, fc.constantFrom('', '\ufeff'), fc.constantFrom('\n', '\r\n', '\r'),
      fc.subarray(['listings', 'tikz', 'multicol', 'amsmath', 'graphicx']), assets, async (folder, name, root, chapter, bom, eol, packages, asset) => {
        const write = text => bom + text.replace(/\n/g, eol);
        const files = [
          { path: folder + name, content: write('% !TeX root\n\\documentclass[a4paper]{book}\n' + packages.map(entry => '\\usepackage[final]{' + entry + '}\n').join('') +
            '\\begin{document}\n' + root + '\n\\include{one}\n\\end{document}\nAfter the end \\begin{document}\n') },
          { path: folder + 'one.tex', content: write(chapter) }, { path: 'pic.png', content: asset },
        ];
        const project = createProject('Book', files, folder + name);
        expect(await projectBuild(project)).toEqual({ files, mainPath: project.rootPath });
        bytes += files[0].content.length + chapter.length;
      }));
    expect(bytes).toBeGreaterThan(RUNS * 100);
  });

  it('puts one document around text without a preamble, without moving its lines', async () => {
    const extras = { '\\href{https://example.org/50%25}{link}': 'hyperref', '\\includegraphics{pic}': 'graphicx', '\\justifying Text': 'ragged2e', '\\textcolor{red}{x}': 'xcolor' };
    await run(fc.asyncProperty(folder, plainName, blocks, fc.array(fc.constantFrom(...Object.keys(extras)), { maxLength: 3 }), blocks, async (folder, name, root, used, chapter) => {
      const note = [...root.map(part => part.source), ...used].join('\n\n') + '\n\n\\input{one}\n% last';
      const files = [{ path: folder + name, content: note }, { path: folder + 'one.tex', content: text(chapter) }];
      const build = await projectBuild(createProject('Note', files, folder + name));
      const main = contentOf(build, build.mainPath);
      const opening = '\\documentclass{article}\\begin{document}', closing = '\n\\end{document}\n';
      expect(main.endsWith(opening + note + closing)).toBe(true);
      const start = main.slice(0, main.length - (opening + note + closing).length);
      expect(start).not.toMatch(/[\r\n]/);
      expect(requested(start)).toEqual(new Set([...needsOf(root, chapter), ...used.map(entry => extras[entry])]));
      expect(files[0].content).toBe(note);
    }));
  });

  it('stays quick with long and unfinished text', async () => {
    const parts = ['\\begin{minted}{x}\n', '\\begin{verbatim}', '\\input{one', '{', '\\verb|', '\\mintinline{a}', '\\begin{lstlisting}[', '\\url{'];
    const files = parts.map((part, i) => ({ path: 'file' + i + '.tex', content: '\\documentclass{article}\n' + part.repeat(20000) }));
    for (const file of files) {
      const at = performance.now();
      await projectBuild(createProject('Long', [file], file.path));
      expect(performance.now() - at, file.path).toBeLessThan(3000);
    }
  }, 30_000);
});

describe('project build, one case at a time', () => {
  const wrap = (body, preamble = '') => '\\documentclass{article}\n' + preamble + '\\begin{document}\n' + body + '\n\\end{document}\n';
  const build = async (files, rootPath = 'main.tex') => {
    const result = await projectBuild(createProject('Book', Object.entries(files).map(([path, content]) => ({ path, content })), rootPath));
    return contentOf(result, result.mainPath);
  };

  it('repairs commands of older drafts, but not in code', async () => {
    const code = '\\verb|\\textcolor{#f00}| % \\textcolor{#f00}\n\\begin{verbatim}\n\\textcolor{transparent}{x}\n\\end{verbatim}';
    const main = await build({ 'main.tex': wrap('\\colorbox{transparent}{a{b}} \\textcolor{#f00}{r} ' + code) });
    expect(main.endsWith(wrap('{a{b}} \\textcolor[HTML]{FF0000}{r} ' + code))).toBe(true);
    const listing = options => wrap('\\begin{lstlisting}[' + options + ']\nx\n\\end{lstlisting}');
    expect((await build({ 'main.tex': listing('numbers=left,language=[Sharp]C,frame=single') })).endsWith(listing('numbers=left,language={[Sharp]C},frame=single'))).toBe(true);
  });

  it('defines a language of the code chooser that listings lacks, wherever listings is loaded', async () => {
    const main = await build({ 'main.tex': wrap('\\input{one}', '\\usepackage{house}\n'), 'house.sty': '\\RequirePackage{listings}\n', 'one.tex': '\\begin{lstlisting}[language=Rust]\nx\n\\end{lstlisting}' });
    expect(main).toContain('\\AddToHook{package/listings/after}{\\lstdefinelanguage{rust}{}}');
  });

  it('puts a document around a note that shows one as an example, but not around one that a file completes', async () => {
    for (const note of ['Start with \\verb|\\documentclass{article}|.', '\\begin{verbatim}\n\\begin{document}\n\\end{verbatim}']) {
      expect(await build({ 'main.tex': note })).toBe('\\documentclass{article}\\begin{document}' + note + '\n\\end{document}\n');
    }
    const root = '\\input{../setup}\n\\begin{document}\nText\n\\end{document}\n';
    expect(await build({ 'paper/main.tex': root, 'setup.tex': '\\documentclass{article}\n' }, 'paper/main.tex')).toBe(root);
    const split = '\\input{whole}\n';
    expect(await build({ 'main.tex': split, 'whole.tex': wrap('Text') })).toBe(split);
  });

  it('says that a root without text cannot be built', async () => {
    for (const empty of ['', '\n\n', '% only a comment\n']) await expect(build({ 'main.tex': empty })).rejects.toThrow('main.tex has no text yet');
  });
});
