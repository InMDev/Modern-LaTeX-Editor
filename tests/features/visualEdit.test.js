import { expect, it } from 'vitest';
import { createProject } from '../../src/features/projects/project';
import { addImage, editDocumentBody, findImage, keepPackages } from '../../src/features/projects/visualEdit';

const root = '\\documentclass{book}\n\\begin{document}\n\\input{chapters/one}\n\\end{document}\n';
const project = (files = {}, rootPath = 'main.tex') => createProject('Book', Object.entries({ [rootPath]: root, 'chapters/one.tex': '\nOne.\n', ...files })
  .map(([path, content]) => ({ path, content })), rootPath);
const read = (value, path) => value.files.find(file => file.path === path).content;

it('keeps a chapter a fragment and loads the packages it needs in the root document', () => {
  const before = project();
  const plain = editDocumentBody(before, 'chapters/one.tex', 'One, edited.');
  expect(read(plain, 'chapters/one.tex')).toBe('\nOne, edited.\n');
  expect(read(plain, 'main.tex')).toBe(root);

  const linked = editDocumentBody(before, 'chapters/one.tex', '\\href{https://example.org}{Link}');
  expect(read(linked, 'chapters/one.tex')).toBe('\n\\href{https://example.org}{Link}\n');
  expect(read(linked, 'main.tex')).toBe(root.replace('\\begin{document}', '\\usepackage{hyperref}\n\\begin{document}'));
  expect(read(before, 'main.tex')).toBe(root);
});

it('leaves packages and listing styles that another project file declares alone', () => {
  const code = '\\begin{lstlisting}\nx\n\\end{lstlisting}';
  const loading = root.replace('\\begin{document}', '\\input{setup}\n\\usepackage{house}\n\\begin{document}');
  const setup = '\\usepackage[final]{listings}\n\\lstset{frame=single}';
  for (const files of [{ 'setup.tex': setup }, { 'house.sty': '\\RequirePackage{inner}', 'inner.sty': setup }]) {
    const styled = project({ ...files, 'main.tex': loading });
    expect(read(editDocumentBody(styled, 'chapters/one.tex', code), 'main.tex')).toBe(loading);
  }
  for (const files of [{ 'setup.tex': '% ' + setup.split('\n')[0], 'main.tex': loading }, { 'other.tex': setup }]) {
    expect(read(editDocumentBody(project(files), 'chapters/one.tex', code), 'main.tex')).toContain('\\usepackage{listings}\n\\lstset{');
  }
});

it('edits a complete document in place and gives an empty root a document', () => {
  const edited = editDocumentBody(project(), 'main.tex', 'New body');
  expect(read(edited, 'main.tex')).toBe('\\documentclass{book}\n\\begin{document}\n\nNew body\n\n\\end{document}\n');
  const empty = createProject('New', [{ path: 'main.tex', content: '' }]);
  expect(read(editDocumentBody(empty, 'main.tex', 'Hello'), 'main.tex')).toBe('\\documentclass{article}\n\\begin{document}\n\nHello\n\n\\end{document}');
  const chapter = editDocumentBody(project({ 'chapters/two.tex': '' }), 'chapters/two.tex', 'Hello');
  expect(read(chapter, 'chapters/two.tex')).toBe('Hello\n');
});

it('resolves images from the root folder, with optional extensions, and never outside the project', () => {
  const png = new Uint8Array([1]), jpg = new Uint8Array([2]);
  const nested = project({ 'assets/plot.png': png, 'paper/photo.JPG': jpg, 'paper/notes.txt': 'text' }, 'paper/main.tex');
  expect(findImage(nested, '../assets/plot.png')).toEqual({ content: png, type: 'image/png' });
  expect(findImage(nested, '../assets/plot')).toEqual({ content: png, type: 'image/png' });
  expect(findImage(nested, './photo.JPG')).toEqual({ content: jpg, type: 'image/jpeg' });
  for (const missing of ['assets/plot.png', '../../assets/plot.png', 'notes.txt', '', 'https://example.org/plot.png', 'blob:http://localhost/1']) {
    expect(findImage(nested, missing)).toBeUndefined();
  }
});

it('adds images beside the root under safe unique names without leaving the open file', () => {
  const content = new Uint8Array([1, 2]);
  const open = { ...project({}, 'paper/main.tex'), activePath: 'chapters/one.tex' };
  const first = addImage(open, 'My plot {1}%.png', content);
  expect(first.reference).toBe('images/My-plot-1.png');
  expect(first.project.activePath).toBe('chapters/one.tex');
  expect(read(first.project, 'paper/images/My-plot-1.png')).toBe(content);
  expect(findImage(first.project, first.reference).content).toBe(content);
  const second = addImage(first.project, 'My plot {1}%.png', content);
  expect(second.reference).toBe('images/My-plot-1-1.png');
  expect(addImage(open, '図.png', content).reference).toBe('images/image.png');
});

it('gives the root its earlier text on undo, except for packages that other files still use', () => {
  const root = packages => '\\documentclass{article}\n' + packages + '\\begin{document}\n\\input{one}\n\\input{two}\n\\end{document}\n';
  const before = root('');
  const after = root('\\usepackage[margin=1in]{geometry}\n\\usepackage{graphicx}\n\\usepackage{hyperref}\n');
  const files = two => [{ path: 'main.tex', content: after }, { path: 'one.tex', content: 'Plain' }, { path: 'two.tex', content: two },
    { path: 'own.tex', content: '\\documentclass{article}\\begin{document}\\includegraphics{x}\\end{document}' }];
  const undone = two => keepPackages(createProject('Book', files(two), 'main.tex', 'one.tex'), before);
  expect(undone('Plain too')).toBe(before);
  expect(undone('\\href{https://example.org}{link}')).toBe(root('\\usepackage{hyperref}\n'));
});
