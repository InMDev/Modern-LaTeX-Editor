import { act, renderHook } from '@testing-library/react';
import { beforeEach, expect, it, vi } from 'vitest';
import { emptyWorkspace, reviseWorkspace } from '../../src/features/documents/workspace';
import { useDocumentWorkspace } from '../../src/features/documents/useDocumentWorkspace';

const storage = vi.hoisted(() => ({ state: null, hold: null, signal: null }));
vi.mock('../../src/features/documents/workspaceStore', () => ({
  WorkspaceConflict: class extends Error {},
  saveWorkspace: async (revision, action) => {
    if (storage.error) throw new Error('storage unavailable');
    if (storage.hold && action.type === 'snapshot') { storage.signal(); await storage.hold; }
    if (revision !== storage.state.revision) throw new Error('revision');
    storage.state = reviseWorkspace(storage.state, action, Date.now());
    return storage.state;
  },
}));

beforeEach(() => { storage.state = emptyWorkspace(); storage.hold = null; storage.signal = null; storage.error = false; });

it('keeps a reopened draft in version history when another file replaces it', async () => {
  const draft = { name: 'Saved notes', source: 'previous session' };
  storage.state = reviseWorkspace(storage.state, { type: 'draft', doc: draft }, 123);
  const { result } = renderHook(() => useDocumentWorkspace(draft, storage.state));
  expect(result.current.dirty).toBe(false);
  const opened = { name: 'New file', source: 'imported' };
  await act(async () => { expect(await result.current.switchDocument(opened, vi.fn())).toBe(true); });
  expect(storage.state.draft.doc).toEqual(opened);
  expect(storage.state.versions).toHaveLength(1);
  expect(storage.state.versions[0].doc).toEqual(draft);
});

it('does not apply an evicted selected version queued behind another write', async () => {
  const doc = (source) => ({ name: 'Draft', source });
  for (let i = 0; i < 20; i++) storage.state = reviseWorkspace(storage.state, { type: 'snapshot', doc: doc(`saved ${i}`) }, i);
  const selected = storage.state.versions.at(-1);
  let release;
  let signal;
  storage.hold = new Promise((resolve) => { release = resolve; });
  const started = new Promise((resolve) => { signal = resolve; });
  storage.signal = signal;
  const { result } = renderHook(() => useDocumentWorkspace(doc('current'), storage.state));
  const apply = vi.fn();
  let snapshot;
  let restore;
  await act(async () => {
    snapshot = result.current.snapshot();
    await started;
    restore = result.current.restore(selected, apply);
    release();
    await snapshot;
    expect(await restore).toBe(false);
  });
  expect(apply).not.toHaveBeenCalled();
  expect(result.current.problem).toMatch(/no longer available/i);
  expect(storage.state.versions.some((entry) => entry.id === selected.id)).toBe(false);
});

it('a manual history snapshot does not mask a later unsaved edit on unload', async () => {
  const doc = (source) => ({ name: 'Draft', source });
  const { result, rerender } = renderHook(({ value }) => useDocumentWorkspace(doc(value), storage.state), { initialProps: { value: 'initial' } });
  await act(async () => { await result.current.toggle(); });
  rerender({ value: 'edit' });
  await act(async () => { expect(await result.current.snapshot()).toBe(true); });
  rerender({ value: 'later edit' });
  const event = new Event('beforeunload', { cancelable: true });
  window.dispatchEvent(event);
  expect(event.defaultPrevented).toBe(true);
});

it('can clear an unavailable version warning and save again', async () => {
  const doc = { name: 'Draft', source: 'current' };
  const { result } = renderHook(() => useDocumentWorkspace(doc, storage.state));
  await act(async () => {
    expect(await result.current.restore({ id: 404, doc }, vi.fn())).toBe(false);
  });
  expect(result.current.problem).toMatch(/no longer available/i);
  act(() => result.current.clearProblem());
  expect(result.current.problem).toBe('');
  await act(async () => { expect(await result.current.snapshot()).toBe(true); });
});


it('does not clear a real storage failure when history closes', async () => {
  const { result } = renderHook(() => useDocumentWorkspace({ name: 'Draft', source: 'current' }, storage.state));
  storage.error = true;
  await act(async () => { expect(await result.current.snapshot()).toBe(false); });
  const warning = result.current.problem;
  expect(warning).toMatch(/download a copy/i);
  act(() => result.current.clearProblem());
  expect(result.current.problem).toBe(warning);
});
