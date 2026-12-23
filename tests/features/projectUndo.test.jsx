import React from 'react';
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { Editor } from '../../src/App';
import ProjectEditor from '../../src/features/projects/ProjectEditor';
import { createProject } from '../../src/features/projects/project';
import { loadProject, saveProject } from '../../src/features/projects/projectStore';

vi.mock('../../src/features/projects/projectStore', () => ({ loadProject: vi.fn(), saveProject: vi.fn() }));
vi.mock('../../src/features/documents/workspaceStore', () => ({ loadWorkspace: vi.fn() }));
vi.mock('../../src/lib/browserCompiler', () => ({ compileLatexInBrowser: vi.fn() }));

const main = '\\documentclass{article}\n\\usepackage[margin=1in]{geometry}\n\\begin{document}\n\\input{chapter}\n\\end{document}\n';
const other = '\\documentclass{report}\n\\begin{document}\nOther text\n\\end{document}\n';
let saved;
beforeEach(() => {
  document.execCommand = () => false;
  document.queryCommandState = () => false;
  window.alert = vi.fn();
  loadProject.mockResolvedValue({ revision: 1, project: createProject('Book', [
    { path: 'main.tex', content: main }, { path: 'other.tex', content: other }, { path: 'chapter.tex', content: 'Chapter text' },
  ], 'main.tex', 'chapter.tex') });
  saveProject.mockImplementation(async (stored, project) => {
    saved = project;
    return { revision: stored.revision + 1, project };
  });
});
afterEach(cleanup);

const settle = () => act(() => new Promise(resolve => setTimeout(resolve, 20)));
const file = path => saved.files.find(entry => entry.path === path).content;
const page = () => screen.getByRole('textbox', { name: 'Visual editor' });
async function type(html) {
  act(() => {
    page().querySelector('p').insertAdjacentHTML('beforeend', html);
    fireEvent.input(page(), { inputType: 'insertParagraph' });
  });
  await settle();
}
async function press(key, options) {
  fireEvent.keyDown(page(), { key, ctrlKey: true, ...options });
  await settle();
}
async function choose(menu, item) {
  fireEvent.click(screen.getByRole('tab', { name: 'Layout' }));
  fireEvent.click(screen.getByRole('button', { name: menu }), { detail: 0 });
  fireEvent.click(screen.getByRole('menuitemradio', { name: item }));
  await settle();
}
async function openChapter() {
  render(<ProjectEditor />);
  await screen.findByRole('button', { name: 'chapter.tex' });
  await settle();
}

it('undo in a chapter takes back its own change to the root file, and redo makes it again', async () => {
  await openChapter();
  await choose('Margins', /Narrow/);
  const narrow = file('main.tex');
  expect(narrow).not.toBe(main);
  await type(' <a href="https://example.org">link</a>');
  expect(file('main.tex')).toContain('{hyperref}');
  await press('z');
  expect(file('main.tex')).toBe(narrow);
  await press('z');
  expect(file('main.tex')).toBe(main);
  await press('z', { shiftKey: true });
  expect(file('main.tex')).toBe(narrow);
});

it('undo after another root file is chosen leaves both root files alone', async () => {
  await openChapter();
  await type(' one');
  await choose('Margins', /Narrow/);
  const narrow = file('main.tex');
  fireEvent.change(screen.getByLabelText('Root TeX file'), { target: { value: 'other.tex' } });
  await settle();
  await type(' two');
  for (let i = 0; i < 4; i++) await press('z');
  expect(file('other.tex')).toBe(other);
  expect(file('main.tex')).toBe(narrow);
  expect(file('chapter.tex').trim()).toBe('Chapter text');
});

it('refuses three columns around a figure before it changes anything', async () => {
  const source = '\\documentclass[twocolumn]{article}\n\\begin{document}\nText\n\n\\begin{figure}\\caption{c}\\end{figure}\n\\end{document}';
  let current;
  function Host() {
    const [value, setValue] = React.useState(source);
    current = value;
    return <Editor latexCode={value} setLatexCode={setValue} activeTab="visual" setActiveTab={() => {}} selectionRequest={null}
      setSelectionRequest={() => {}} projectFile={{ root: null, editBody() {}, findImage() {} }} />;
  }
  render(<Host />);
  await choose('Columns', /Three/);
  expect(window.alert).toHaveBeenCalledTimes(1);
  expect(current).toBe(source);
});

it('undo in the root file keeps a package that a chapter came to need', async () => {
  await openChapter();
  fireEvent.click(screen.getByRole('button', { name: 'main.tex' }));
  await settle();
  await type(' first');
  await type(' <a href="https://a.example">a</a>');
  expect(file('main.tex')).toContain('{hyperref}');
  fireEvent.click(screen.getByRole('button', { name: 'chapter.tex' }));
  await settle();
  await type(' <a href="https://b.example">b</a>');
  fireEvent.click(screen.getByRole('button', { name: 'main.tex' }));
  await settle();
  await press('z');
  expect(file('main.tex')).not.toContain('a.example');
  expect(file('main.tex')).toContain('first');
  expect(file('main.tex').match(/\{hyperref\}/g)).toHaveLength(1);
  await press('z');
  expect(file('main.tex')).not.toContain('first');
  expect(file('main.tex').match(/\{hyperref\}/g)).toHaveLength(1);
  await press('z', { shiftKey: true });
  await press('z', { shiftKey: true });
  expect(file('main.tex')).toContain('a.example');
  expect(file('main.tex').match(/\{hyperref\}/g)).toHaveLength(1);
});

it('draws a replaced file again after a key press that left its text alone', async () => {
  await openChapter();
  await type(' word');
  await type('');
  window.confirm = () => true;
  const replace = async content => {
    fireEvent.change(screen.getByLabelText('Import project files'), { target: { files: [
      { name: 'chapter.tex', arrayBuffer: async () => new TextEncoder().encode(content).buffer }] } });
    await settle();
  };
  await replace('Replacement');
  expect(page().textContent).toContain('Replacement');
  await type(' typed');
  expect(file('chapter.tex').trim()).toBe('Replacement typed');
  fireEvent.click(screen.getByRole('button', { name: 'main.tex' }));
  await settle();
  fireEvent.change(screen.getByLabelText('Import project files'), { target: { files: [
    { name: 'main.tex', arrayBuffer: async () => new Uint8Array([233, 65]).buffer }] } });
  await settle();
  expect(screen.getByRole('alert').textContent).toMatch(/main\.tex is not UTF-8 text/);
  expect(file('main.tex')).toBe(main);
});
