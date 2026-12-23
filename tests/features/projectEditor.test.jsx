import React from 'react';
import { act, fireEvent, render, renderHook, screen, waitFor } from '@testing-library/react';
import { beforeEach, expect, it, vi } from 'vitest';
import ProjectEditor from '../../src/features/projects/ProjectEditor';
import { addFiles, createProject } from '../../src/features/projects/project';
import { useProject } from '../../src/features/projects/useProject';
import { loadProject, saveProject } from '../../src/features/projects/projectStore';
import { loadWorkspace } from '../../src/features/documents/workspaceStore';
import { compileLatexInBrowser } from '../../src/lib/browserCompiler';

vi.mock('../../src/features/projects/projectStore', () => ({ loadProject: vi.fn(), saveProject: vi.fn() }));
vi.mock('../../src/features/documents/workspaceStore', () => ({ loadWorkspace: vi.fn() }));
vi.mock('../../src/lib/browserCompiler', () => ({ compileLatexInBrowser: vi.fn() }));

function deferred() {
  let resolve;
  const promise = new Promise(done => { resolve = done; });
  return { promise, resolve };
}

const beforeUnload = () => !window.dispatchEvent(new Event('beforeunload', { cancelable: true }));
const project = () => createProject('Book', [{ path: 'main.tex', content: 'Root' }, { path: 'chap/intro.tex', content: 'Chapter' }]);

beforeEach(() => {
  vi.resetAllMocks();
  loadProject.mockResolvedValue({ revision: 7, project: project() });
  saveProject.mockImplementation(async (snapshot, next) => ({ revision: snapshot.revision + 1, project: next }));
});

it('serializes atomic multi-file edits and resolves each promise after its own durable write', async () => {
  const hold = deferred();
  saveProject.mockImplementationOnce(async (snapshot, next) => {
    await hold.promise;
    return { revision: snapshot.revision + 1, project: next };
  });
  const { result } = renderHook(useProject);
  await waitFor(() => expect(result.current.project).toBeTruthy());
  let first, second, firstSaved = false;
  act(() => {
    first = result.current.applyProject(current => addFiles(current, [{ path: 'a.bib', content: 'A' }, { path: 'b.bib', content: 'B' }]));
    second = result.current.applyProject(current => ({ ...current, activePath: 'b.bib' }));
    first.then(() => { firstSaved = true; });
  });
  await waitFor(() => expect(saveProject).toHaveBeenCalledTimes(1));
  expect(result.current.project.activePath).toBe('b.bib');
  expect(firstSaved).toBe(false);
  expect(beforeUnload()).toBe(true);
  await act(async () => { hold.resolve(); await Promise.all([first, second]); });
  expect(saveProject.mock.calls.map(([prev, next]) => [prev.revision, next.files.length, next.activePath])).toEqual([
    [7, 4, 'a.bib'], [8, 4, 'b.bib'],
  ]);
  await result.current.applyProject(current => current);
  expect(saveProject).toHaveBeenCalledTimes(2);
  expect(beforeUnload()).toBe(false);
  expect(result.current.saving).toBe(false);
});

it('preserves local edits after a failed recovery, prevents overwrite and recognizes an exported copy', async () => {
  loadProject.mockRejectedValue(new Error('Unrecognized record'));
  const { result } = renderHook(useProject);
  await waitFor(() => expect(result.current.problem).toMatch(/recover/));
  expect(beforeUnload()).toBe(false);
  await act(async () => {
    await expect(result.current.applyProject(current => addFiles(current, [{ path: 'notes', content: 'Keep' }]))).rejects.toThrow(/unavailable/);
  });
  expect(beforeUnload()).toBe(true);
  expect(result.current.project.files[0].content).toBe('Keep');
  expect(saveProject).not.toHaveBeenCalled();
  result.current.markExported(result.current.project);
  expect(beforeUnload()).toBe(false);
});

it('discards the compiler response when a child changes mid-build and retains the selected root', async () => {
  const first = deferred();
  compileLatexInBrowser.mockReturnValueOnce(first.promise).mockRejectedValueOnce(Object.assign(new Error('Root failed'), { log: 'Details here' }));
  render(<ProjectEditor />);
  await screen.findByRole('button', { name: 'chap/intro.tex' });
  fireEvent.click(screen.getByRole('button', { name: 'chap/intro.tex' }));
  const editor = await screen.findByRole('textbox', { name: 'LaTeX source' });
  await waitFor(() => expect(editor.value).toBe('Chapter'));
  fireEvent.click(screen.getByRole('button', { name: 'Preview PDF' }));
  const [snapshot, options] = compileLatexInBrowser.mock.calls[0];
  expect(snapshot.rootPath).toBe('main.tex');
  expect(snapshot.activePath).toBe('chap/intro.tex');
  expect(options.shouldRun()).toBe(true);
  fireEvent.change(editor, { target: { value: 'New chapter' } });
  expect(options.shouldRun()).toBe(false);
  await act(async () => { first.resolve({ pdf: new Blob(), log: 'Old result' }); await first.promise; });
  expect(screen.queryByTitle('Project PDF')).toBeNull();
  expect(screen.queryByText('Old result')).toBeNull();
  fireEvent.click(screen.getByRole('button', { name: 'Preview PDF' }));
  await screen.findByText('Root failed');
  expect(screen.getByText('Details here')).toBeTruthy();
  fireEvent.click(screen.getByRole('button', { name: 'Close preview' }));
  expect(screen.queryByText('Root failed')).toBeNull();
});

it('validates file mutations before updating either the editor or durable state', async () => {
  render(<ProjectEditor />);
  fireEvent.click(await screen.findByRole('button', { name: 'New file' }));
  const name = screen.getByLabelText('New file name');
  for (const [value, problem] of [['../bad.tex', /cannot be used/], ['chap/intro', /already exists/]]) {
    fireEvent.change(name, { target: { value } });
    fireEvent.keyDown(name, { key: 'Enter' });
    expect(screen.getByRole('alert').textContent).toMatch(problem);
  }
  expect(saveProject).not.toHaveBeenCalled();
  fireEvent.keyDown(name, { key: 'Escape' });
  expect(screen.queryByLabelText('New file name')).toBeNull();
});

it.each([
  ['the sample document', null, 'Untitled project', true],
  ['a copy of the autosaved document', { draft: { doc: { name: 'Paper', source: 'Draft text' } } }, 'Paper', false],
])('starts an empty browser with %s and stores every file with the first edit', async (_, workspace, name, sample) => {
  loadWorkspace.mockResolvedValue(workspace);
  loadProject.mockResolvedValue({ revision: 0, project: createProject('Untitled project', []) });
  const { result } = renderHook(useProject);
  await waitFor(() => expect(result.current.project).toBeTruthy());
  expect(result.current.project.name).toBe(name);
  expect(result.current.untouched.sample).toBe(sample);
  expect(beforeUnload()).toBe(false);
  expect(saveProject).not.toHaveBeenCalled();
  await act(() => result.current.applyProject(current => addFiles(current, [{ path: 'notes.txt', content: 'New' }])));
  const [previous, next] = saveProject.mock.calls[0];
  expect(previous.project.files).toEqual([]);
  expect(next.files.map(file => file.path)).toEqual(['main.tex', 'notes.txt']);
  expect(result.current.untouched).toBeNull();
});

it('replaces an untouched starter without asking, and asks before replacing edited work', async () => {
  loadWorkspace.mockResolvedValue(null);
  loadProject.mockResolvedValue({ revision: 0, project: createProject('Untitled project', []) });
  const ask = vi.spyOn(window, 'confirm').mockReturnValue(false);
  // jsdom has no File.arrayBuffer.
  const folder = name => [Object.assign(new File([name], 'main.tex'), {
    webkitRelativePath: name + '/main.tex', arrayBuffer: async () => new TextEncoder().encode(name).buffer,
  })];
  render(<ProjectEditor />);
  fireEvent.change(await screen.findByLabelText('Import project folder'), { target: { files: folder('First') } });
  await screen.findByRole('heading', { name: 'First' });
  expect(ask).not.toHaveBeenCalled();
  fireEvent.change(screen.getByLabelText('Import project folder'), { target: { files: folder('Second') } });
  await waitFor(() => expect(ask).toHaveBeenCalledTimes(1));
  expect(screen.queryByRole('heading', { name: 'Second' })).toBeNull();
  ask.mockRestore();
});
