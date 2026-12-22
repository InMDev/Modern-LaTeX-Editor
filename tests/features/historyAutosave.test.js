import { expect, it } from 'vitest';
import { emptyWorkspace, readWorkspace, reviseWorkspace, VERSION_LIMIT } from '../../src/features/documents/workspace';

const doc = (source) => ({ name: 'Draft', source });
const save = (state, source, at) => reviseWorkspace(state, { type: 'draft', doc: doc(source) }, at);
const snapshot = (state, source, at) => reviseWorkspace(state, { type: 'snapshot', doc: doc(source) }, at);

it('keeps the latest draft and groups older changed autosaves into periodic checkpoints', () => {
  let state = save(emptyWorkspace(), 'first', 1000);
  state = save(state, 'second', 1750);
  state = save(state, 'third', 2500);
  expect(state.draft.doc).toEqual(doc('third'));
  expect(state.versions.map(({ kind, doc }) => [kind, doc.source])).toEqual([['autosave', 'first']]);
  state = save(state, 'later', 32000);
  state = save(state, 'latest', 33000);
  expect(state.versions.map(({ kind, doc }) => [kind, doc.source])).toEqual([['autosave', 'later'], ['autosave', 'first']]);
  expect(save(state, 'latest', 35000)).toBe(state);
  expect(readWorkspace(JSON.parse(JSON.stringify(state)))).toEqual(state);
});

it('restores the latest draft as a history entry and preserves the current document', () => {
  const state = save(emptyWorkspace(), 'latest draft', 1000);
  const next = reviseWorkspace(state, { type: 'restore', id: 'draft', doc: doc('unsaved edit') }, 1250);
  expect(next.draft.doc).toEqual(doc('latest draft'));
  expect(next.versions[0].doc).toEqual(doc('unsaved edit'));
});

it('keeps a distinct latest draft when restoring an older checkpoint', () => {
  let state = snapshot(emptyWorkspace(), 'manual', 100);
  state = save(state, 'latest draft', 1000);
  const next = reviseWorkspace(state, { type: 'restore', id: state.versions[0].id, doc: doc('unsaved edit') }, 1300);
  expect(next.draft.doc).toEqual(doc('manual'));
  expect(next.versions.map(({ doc }) => doc.source)).toEqual(['unsaved edit', 'latest draft', 'manual']);
  expect(readWorkspace(JSON.parse(JSON.stringify(next)))).toEqual(next);
});

it('bounds automatic checkpoints without evicting manual versions and leaves autosave off alone', () => {
  let state = emptyWorkspace();
  for (let i = 0; i < VERSION_LIMIT; i++) state = snapshot(state, `manual ${i}`, i);
  for (let i = 0; i < 42; i++) state = save(state, `auto ${i}`, 40000 * (i + 1));
  expect(state.versions.map(({ doc }) => doc.source)).toEqual(Array.from({ length: VERSION_LIMIT }, (_, i) => `manual ${VERSION_LIMIT - 1 - i}`));
  let automatic = emptyWorkspace();
  for (let i = 0; i < 42; i++) automatic = save(automatic, `auto ${i}`, 40000 * (i + 1));
  expect(automatic.versions).toHaveLength(10);
  expect(automatic.versions[0].doc).toEqual(doc('auto 40'));
  const off = reviseWorkspace(automatic, { type: 'toggle', enabled: false }, 1800000);
  expect(off.versions[0]).toMatchObject({ kind: 'autosave', doc: doc('auto 41') });
  expect(off.draft).toBeNull();
  expect(save(off, 'not stored', 1900000)).toBe(off);
  expect(readWorkspace(snapshot(emptyWorkspace(), 'legacy', 100)).versions[0].doc).toEqual(doc('legacy'));
});

it('restores the draft the user selected even if a newer draft was queued, and preserves that newer draft', () => {
  let state = save(emptyWorkspace(), 'chosen draft', 1000);
  const selectedDraft = state.draft;
  state = save(state, 'newer draft', 1750);
  const restored = reviseWorkspace(state, { type: 'restore', id: 'draft', selectedDraft, doc: doc('newer draft') }, 1800);
  expect(restored.draft.doc).toEqual(doc('chosen draft'));
  expect(restored.versions.some((entry) => entry.doc.source === 'newer draft')).toBe(true);
  expect(readWorkspace(JSON.parse(JSON.stringify(restored)))).toEqual(restored);
});

it('leaves an empty draft state unchanged if a stale selection is restored', () => {
  const state = emptyWorkspace();
  const next = reviseWorkspace(state, { type: 'restore', id: 'draft', selectedDraft: { at: 1, doc: doc('old') }, doc: doc('current') }, 2);
  expect(next).toBe(state);
});

it('keeps an existing duplicate draft when a full history is restored or switched', () => {
  let state = save(emptyWorkspace(), 'B', 100);
  state = save(state, 'another', 1000);
  for (let i = 0; i < 19; i++) state = snapshot(state, `manual ${i}`, 2000 + i);
  state = save(state, 'B', 10000);
  const selected = state.versions.find((entry) => entry.doc.source === 'manual 18');
  const restored = reviseWorkspace(state, { type: 'restore', id: selected.id, doc: doc('unsaved C') }, 11000);
  expect(restored.versions.some((entry) => entry.doc.source === 'B')).toBe(true);
  expect(restored.versions.some((entry) => entry.doc.source === 'unsaved C')).toBe(true);
  expect(restored.draft.doc).toEqual(doc('manual 18'));
  const switched = reviseWorkspace(state, { type: 'switch', doc: doc('new file'), previous: doc('unsaved C') }, 11000);
  expect(switched.versions.some((entry) => entry.doc.source === 'B')).toBe(true);
  expect(switched.versions.some((entry) => entry.doc.source === 'unsaved C')).toBe(true);
});

it('retains recently repeated checkpoints even when an older duplicate existed', () => {
  let state = emptyWorkspace();
  for (let i = 0; i <= 10; i++) state = save(state, `A${i}`, (i + 1) * 40000);
  state = save(state, 'A1', 480000);
  state = save(state, 'B', 520000);
  state = save(state, 'C', 560000);
  expect(state.versions.some((entry) => entry.doc.source === 'A1')).toBe(true);
  expect(readWorkspace(JSON.parse(JSON.stringify(state)))).toEqual(state);
});

it('preserves the draft when recovery is declined even if it already appears in full history', () => {
  let state = save(emptyWorkspace(), 'B', 100);
  state = save(state, 'another', 1000);
  for (let i = 0; i < 19; i++) state = snapshot(state, `manual ${i}`, 2000 + i);
  state = save(state, 'B', 10000);
  const next = reviseWorkspace(state, { type: 'decline', currentChanged: false, doc: doc('current') }, 11000);
  expect(next.draft).toBeNull();
  expect(next.versions.some((entry) => entry.doc.source === 'B')).toBe(true);
});
