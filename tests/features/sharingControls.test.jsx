import React from 'react';
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import * as Y from 'yjs';
import { compileLatexInBrowser } from '../../src/lib/browserCompiler';
import { createProject } from '../../src/features/projects/project';
import ShareButton from '../../src/features/sharing/ShareButton';
import SharedWorkspace from '../../src/features/sharing/SharedWorkspace';
import { encodeProject, parseShare, readSharedProject, shareLocation } from '../../src/features/sharing/sharedProject';

vi.mock('../../src/lib/browserCompiler', () => ({ compileLatexInBrowser: vi.fn() }));

const service = 'https://sharing.example.test/tex';
const id = '123456789ABCDEFGHIJKLMNOPQRSTU_-';
const raw = 'Heading\r\nBody 🪴';
const paper = () => createProject('Research notes', [
  { path: 'main.tex', content: raw }, { path: 'chapter.tex', content: 'Chapter' },
  { path: 'assets/figure.png', content: Uint8Array.of(0, 127, 255) },
]);
const button = name => screen.getByRole('button', { name, exact: true });
const click = name => fireEvent.click(button(name));
const field = name => screen.getByRole('textbox', { name, exact: true });
const input = (element, value) => fireEvent.change(element, { target: { value } });
const deferred = () => {
  let resolve, reject;
  const promise = new Promise((yes, no) => { resolve = yes; reject = no; });
  return { promise, resolve, reject };
};

function setupRelay(initial = paper()) {
  const doc = new Y.Doc();
  Y.applyUpdate(doc, encodeProject(initial));
  let revision = 1;
  doc.on('update', () => revision++);
  const fetch = vi.fn(async (_url, opts) => {
    if (opts.method === 'POST') Y.applyUpdate(doc, opts.body);
    const etag = '"' + revision + '"';
    if (opts.headers?.['If-None-Match'] === etag) return new Response(null, { status: 304 });
    return new Response(Y.encodeStateAsUpdate(doc), { headers: { ETag: etag } });
  });
  vi.stubGlobal('fetch', fetch);
  return { doc, fetch };
}

function openShared(kind) {
  history.replaceState(null, '', shareLocation(location.href, service, kind, id));
  return render(<SharedWorkspace />);
}

afterEach(() => {
  cleanup();
  history.replaceState(null, '', '/');
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  vi.mocked(compileLatexInBrowser).mockReset();
});

it('publishes only after consent, shows service and project errors, and makes snapshot and live links selectable', async () => {
  const pending = deferred();
  const getProject = vi.fn().mockRejectedValueOnce(new Error('Missing image')).mockResolvedValue(paper());
  const fetch = vi.fn().mockImplementationOnce(() => pending.promise).mockResolvedValueOnce(Response.json({ id }));
  vi.stubGlobal('fetch', fetch);
  const view = render(<ShareButton getProject={getProject} label="Share document" disabled />);
  expect(button('Share document').disabled).toBe(true);
  view.rerender(<ShareButton getProject={getProject} label="Share document" />);
  button('Share document').focus();
  click('Share document');
  expect(screen.getByRole('dialog', { name: 'Share project' }).open).toBe(true);
  expect(screen.getByText(/sends the source and included files to this service/)).toBeTruthy();
  expect(button('Create snapshot').disabled).toBe(true);
  const url = field('Sharing service URL');
  input(url, 'bad');
  click('Create snapshot');
  await screen.findByRole('alert');
  expect(getProject).not.toHaveBeenCalled();
  input(url, service);
  click('Create snapshot');
  expect((await screen.findByRole('alert')).textContent).toContain('Missing image');
  expect(fetch).not.toHaveBeenCalled();
  click('Create snapshot');
  await waitFor(() => expect(fetch).toHaveBeenCalledTimes(1));
  expect(screen.getByRole('status').textContent).toContain('Creating link');
  expect(button('Create live room').disabled).toBe(true);
  expect(url.disabled).toBe(true);
  const [endpoint, options] = fetch.mock.calls[0];
  expect(endpoint).toBe(service + '/snapshots');
  expect(options.method).toBe('POST');
  expect(options.headers['Content-Type']).toBe('application/octet-stream');
  const snapshot = new Y.Doc();
  Y.applyUpdate(snapshot, options.body);
  expect(readSharedProject(snapshot)).toEqual(paper());
  snapshot.destroy();
  await act(async () => { pending.resolve(Response.json({ id })); await pending.promise; });
  const link = await screen.findByRole('textbox', { name: 'Share link' });
  expect(link.readOnly).toBe(true);
  fireEvent.focus(link);
  expect([link.selectionStart, link.selectionEnd]).toEqual([0, link.value.length]);
  expect(parseShare(link.value)).toMatchObject({ endpoint: service + '/snapshots/' + id, live: false });
  expect(screen.getByRole('link', { name: 'Open shared project' }).href).toBe(link.value);
  input(url, service + '/');
  expect(screen.queryByRole('textbox', { name: 'Share link' })).toBeNull();
  click('Create live room');
  const live = await screen.findByRole('textbox', { name: 'Share link' });
  expect(parseShare(live.value)).toMatchObject({ endpoint: service + '/rooms/' + id, live: true });
  fireEvent(screen.getByRole('dialog'), new Event('cancel', { cancelable: true }));
  expect(screen.queryByRole('dialog')).toBeNull();
  view.rerender(<ShareButton getProject={getProject} />);
  click('Share project');
  click('Close');
  expect(screen.queryByRole('dialog')).toBeNull();
});

it('identifies the service before joining, reports malformed links and network failures, and keeps snapshots read-only', async () => {
  const { fetch, doc } = setupRelay();
  const invalid = render(<SharedWorkspace />);
  expect(screen.getByRole('alert').textContent).toMatch(/incomplete or invalid/);
  expect(screen.getByRole('link', { name: 'Back to my editor' }).getAttribute('href')).toBe('/');
  expect(fetch).not.toHaveBeenCalled();
  invalid.unmount();
  const failed = openShared('snapshots');
  expect(screen.getByText(service).textContent).toBe(service);
  expect(screen.getByText(/read-only copy/)).toBeTruthy();
  expect(fetch).not.toHaveBeenCalled();
  fetch.mockRejectedValueOnce(new Error('Connection lost'));
  click('Open snapshot');
  await screen.findByText(/Unable to open snapshot.*Connection lost/);
  expect(screen.queryByRole('textbox')).toBeNull();
  failed.unmount();
  openShared('snapshots');
  click('Open snapshot');
  await screen.findByText('Read-only snapshot');
  expect(field('Shared source').readOnly).toBe(true);
  expect(fireEvent.keyDown(field('Shared source'), { key: 'z', ctrlKey: true })).toBe(true);
  const files = screen.getByRole('combobox', { name: 'Project file' });
  input(files, 'assets/figure.png');
  expect(screen.getByText('assets/figure.png · 3 bytes')).toBeTruthy();
  input(files, 'chapter.tex');
  expect(field('Shared source').value).toBe('Chapter');
  expect(fetch.mock.calls.every(([, options]) => options.method !== 'POST')).toBe(true);
  doc.destroy();
});

it('tracks a selection across remote CRLF edits and scopes keyboard and native undo to the local writer', async () => {
  const { doc, fetch } = setupRelay();
  openShared('rooms');
  expect(screen.getByText(/everyone who has its link/)).toBeTruthy();
  click('Join live room');
  await screen.findByText(/^Synced/);
  const editor = field('Shared source');
  expect(editor.readOnly).toBe(false);
  const initial = editor.value;
  const local = initial + ' LOCAL';
  editor.focus();
  input(editor, local);
  await waitFor(() => expect(doc.getMap('files').get('main.tex').toString()).toBe(raw + ' LOCAL'));
  const start = local.indexOf('Body');
  editor.setSelectionRange(start, start + 4);
  doc.getMap('files').get('main.tex').insert(0, 'Remote\r\n');
  fireEvent(window, new Event('online'));
  await waitFor(() => expect(editor.value).toBe('Remote\n' + local));
  expect([editor.selectionStart, editor.selectionEnd]).toEqual([start + 7, start + 11]);
  for (const options of [{ key: 'z' }, { key: 'x', ctrlKey: true }, { key: 'z', ctrlKey: true, altKey: true }]) {
    expect(fireEvent.keyDown(editor, options)).toBe(true);
    expect(editor.value).toContain('LOCAL');
  }
  expect(fireEvent.keyDown(editor, { key: 'z', ctrlKey: true })).toBe(false);
  expect(editor.value).toBe('Remote\n' + initial);
  expect(fireEvent.keyDown(editor, { key: 'Z', metaKey: true, shiftKey: true })).toBe(false);
  expect(editor.value).toBe('Remote\n' + local);
  const native = inputType => fireEvent(editor, new InputEvent('beforeinput', { bubbles: true, cancelable: true, inputType }));
  expect(native('insertText')).toBe(true);
  expect(native('historyUndo')).toBe(false);
  expect(editor.value).toBe('Remote\n' + initial);
  expect(native('historyRedo')).toBe(false);
  expect(editor.value).toBe('Remote\n' + local);
  fireEvent.keyDown(editor, { key: 'z', metaKey: true });
  fireEvent.keyDown(editor, { key: 'y', ctrlKey: true });
  expect(editor.value).toBe('Remote\n' + local);
  expect(fetch.mock.calls.some(([, opts]) => opts.method === 'POST')).toBe(true);
  doc.destroy();
});

it('downloads the selected project, hides outdated PDF results and reports current compile or download failures', async () => {
  const { doc } = setupRelay();
  const create = vi.spyOn(URL, 'createObjectURL').mockReturnValue('blob:test');
  const revoke = vi.spyOn(URL, 'revokeObjectURL').mockImplementation(() => {});
  let filename;
  vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(function () { filename = this.download; });
  const old = deferred(), pdf = new Blob(['%PDF-'], { type: 'application/pdf' });
  vi.mocked(compileLatexInBrowser).mockReturnValueOnce(old.promise)
    .mockRejectedValueOnce(new Error('Compile error')).mockResolvedValueOnce({ pdf });
  const ui = openShared('rooms');
  click('Join live room');
  await screen.findByText(/^Synced/);
  click('Download project');
  expect(filename).toBe('Research notes.zip');
  expect(create.mock.calls[0][0].type).toBe('application/zip');
  create.mockImplementationOnce(() => { throw new Error('Download unavailable'); });
  click('Download project');
  expect(screen.getByRole('alert').textContent).toMatch(/Download unavailable/);
  click('Preview PDF');
  const [built, { shouldRun }] = vi.mocked(compileLatexInBrowser).mock.calls[0];
  expect(built).toEqual(paper());
  expect(shouldRun()).toBe(true);
  expect(button('Compiling…').disabled).toBe(true);
  input(field('Shared source'), 'Latest');
  expect(shouldRun()).toBe(false);
  await act(async () => { old.resolve({ pdf }); await old.promise; });
  expect(screen.queryByTitle('Shared project PDF')).toBeNull();
  click('Preview PDF');
  expect((await screen.findByRole('alert')).textContent).toBe('Compile error');
  input(field('Shared source'), 'Corrected source');
  expect(screen.queryByRole('alert')).toBeNull();
  click('Preview PDF');
  expect((await screen.findByTitle('Shared project PDF')).getAttribute('src')).toBe('blob:test');
  input(field('Shared source'), 'Latest again');
  expect(screen.queryByTitle('Shared project PDF')).toBeNull();
  ui.unmount();
  expect(revoke).toHaveBeenCalledWith('blob:test');
  doc.destroy();
});

it('disables preview for a snapshot without a TeX root', async () => {
  const { doc } = setupRelay(createProject('Assets', [{ path: 'figure.png', content: Uint8Array.of(1) }]));
  openShared('snapshots');
  click('Open snapshot');
  await screen.findByText('Read-only snapshot');
  expect(button('Preview PDF').disabled).toBe(true);
  expect(button('Download project').disabled).toBe(false);
  doc.destroy();
});

it('leaves the old session on a new fragment and asks for consent again on history navigation', async () => {
  const { doc, fetch } = setupRelay();
  openShared('rooms');
  const roomLink = location.href;
  click('Join live room');
  await screen.findByText(/^Synced/);
  const editor = field('Shared source');
  expect(editor.readOnly).toBe(false);
  const initialCount = fetch.mock.calls.length;
  const snapshotId = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ1234_-';
  const snapshotLink = shareLocation(location.href, 'https://snapshot.example.test', 'snapshots', snapshotId);
  location.hash = new URL(snapshotLink).hash;
  await screen.findByRole('button', { name: 'Open snapshot' });
  expect(screen.queryByRole('textbox')).toBeNull();
  expect(screen.getByText('https://snapshot.example.test')).toBeTruthy();
  expect(fetch).toHaveBeenCalledTimes(initialCount);
  click('Open snapshot');
  await screen.findByText('Read-only snapshot');
  expect(field('Shared source').readOnly).toBe(true);
  expect(fetch.mock.calls.at(-1)[0]).toBe('https://snapshot.example.test/snapshots/' + snapshotId);
  const afterSnapshot = fetch.mock.calls.length;
  history.replaceState(null, '', roomLink);
  fireEvent(window, new PopStateEvent('popstate'));
  await screen.findByRole('button', { name: 'Join live room' });
  expect(screen.queryByRole('textbox')).toBeNull();
  expect(fetch).toHaveBeenCalledTimes(afterSnapshot);
  doc.destroy();
});
