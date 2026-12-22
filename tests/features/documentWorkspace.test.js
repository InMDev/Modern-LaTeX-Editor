import { describe, expect, it } from 'vitest';
import fc from 'fast-check';
import { documentName, downloadName, emptyWorkspace, reviseWorkspace, readWorkspace, VERSION_LIMIT } from '../../src/features/documents/workspace';

const doc = (source, name = 'Draft') => ({ name, source });
const at = (workspace, action) => reviseWorkspace(workspace, action, 1000);

it('accepts a title without changing LaTeX and makes portable, consistent download names', () => {
  expect(documentName('  Résumé 2026.TEX  ')).toBe('Résumé 2026');
  expect(documentName('Report.tex .TEX')).toBe('Report');
  expect(documentName('😀')).toBe('😀');
  expect(documentName('bad\uD800')).toBeNull();
  expect(downloadName('Résumé 2026', 'tex')).toBe('Résumé 2026.tex');
  expect(downloadName('Résumé 2026', 'pdf')).toBe('Résumé 2026.pdf');
  expect(downloadName('Untitled', 'tex')).toBe('Untitled.tex');
  for (const bad of ['', '  ', '../main', 'folder\\report', 'NUL.txt', 'COM1', 'bad\u0000name', '.', '\u202ereport', 'a'.repeat(121)]) {
    expect(documentName(bad)).toBeNull();
  }
});

it('updates the draft without a version per keystroke and preserves empty source exactly', () => {
  const saved = at(emptyWorkspace(), { type: 'draft', doc: doc('') });
  expect(saved.draft.doc).toEqual(doc(''));
  expect(saved.versions).toEqual([]);
  expect(at(saved, { type: 'draft', doc: doc('') })).toBe(saved);
});

it('archives the draft on decline and does not write drafts with autosave off', () => {
  const saved = at(emptyWorkspace(), { type: 'draft', doc: doc('first') });
  const declined = at(saved, { type: 'decline' });
  expect(declined.draft).toBeNull();
  expect(declined.versions[0].doc).toEqual(doc('first'));
  const off = at(saved, { type: 'toggle', enabled: false });
  expect(off.draft).toBeNull();
  expect(off.versions[0].doc).toEqual(doc('first'));
  expect(at(off, { type: 'draft', doc: doc('second') })).toBe(off);
  expect(at(off, { type: 'snapshot', doc: doc('manual') }).versions[0].doc.source).toBe('manual');
});

it('rejects malformed or newer-schema records without treating them like an empty workspace', () => {
  for (const invalid of [null, {}, { ...emptyWorkspace(), schema: 2 }, { ...emptyWorkspace(), revision: -1 }, { ...emptyWorkspace(), versions: [null] }]) {
    expect(() => readWorkspace(invalid)).toThrow();
  }
  expect(readWorkspace(undefined)).toEqual(emptyWorkspace());
});

it('archives edits made during recovery before restoring the saved draft', () => {
  const saved = at(emptyWorkspace(), { type: 'draft', doc: doc('old draft') });
  const decided = at(saved, { type: 'recover', currentChanged: true, doc: doc('new edits') });
  expect(decided.draft.doc.source).toBe('old draft');
  expect(decided.versions[0].doc.source).toBe('new edits');
  const kept = at(saved, { type: 'decline', currentChanged: true, doc: doc('new edits') });
  expect(kept.draft.doc.source).toBe('new edits');
  expect(kept.versions[0].doc.source).toBe('old draft');
});

it('refreshes a stale draft when restoring a version equal to the current editor', () => {
  let state = at(emptyWorkspace(), { type: 'snapshot', doc: doc('chosen') });
  state = at(state, { type: 'draft', doc: doc('older autosave') });
  const restored = at(state, { type: 'restore', id: state.versions[0].id, doc: doc('chosen') });
  expect(restored.draft.doc.source).toBe('chosen');
  expect(restored.versions.map(({ doc }) => doc.source)).toEqual(['older autosave', 'chosen']);
});

it('retains the selected oldest version and the replaced document when restoring with full history and autosave off', () => {
  let workspace = at(emptyWorkspace(), { type: 'toggle', enabled: false });
  for (let i = 0; i < VERSION_LIMIT; i++) workspace = at(workspace, { type: 'snapshot', doc: doc(`version ${i}`) });
  const oldest = workspace.versions.at(-1);
  const restored = at(workspace, { type: 'restore', id: oldest.id, doc: doc('current work') });
  expect(restored.versions).toHaveLength(VERSION_LIMIT);
  expect(restored.versions.some((version) => version.id === oldest.id)).toBe(true);
  expect(restored.versions[0].doc.source).toBe('current work');
  expect(readWorkspace(JSON.parse(JSON.stringify(restored)))).toEqual(restored);
});

describe('generated workspace invariants', () => {
  it('only creates portable filenames and strips an optional .tex suffix once on input', () => {
    fc.assert(fc.property(fc.string({ unit: 'binary', maxLength: 180 }), (raw) => {
      const name = documentName(raw);
      if (name === null) return;
      expect(name).toBe(name.trim());
      expect(documentName(name)).toBe(name);
      for (const ext of ['tex', 'pdf']) {
        const filename = downloadName(name, ext);
        expect(filename).not.toMatch(/[\\/:*?"<>|\u0000-\u001f]/);
        expect(filename).toBe(`${name}.${ext}`);
        expect(new TextEncoder().encode(filename).length).toBeLessThanOrEqual(255);
      }
    }), { seed: 130001, numRuns: 1000 });
  });

  it('restores exact arbitrary source while retaining the document replaced by the restore', () => {
    fc.assert(fc.property(fc.string({ unit: 'binary', maxLength: 120 }), fc.string({ unit: 'binary', maxLength: 120 }), (earlier, later) => {
      const previous = doc(earlier, 'Earlier');
      const current = doc(later, 'Current');
      const saved = at(emptyWorkspace(), { type: 'snapshot', doc: previous });
      const restored = at(saved, { type: 'restore', id: saved.versions[0].id, doc: current });
      expect(restored.draft.doc).toEqual(previous);
      expect(restored.versions[0].doc).toEqual(current);
      expect(at(restored, { type: 'restore', id: -1, doc: current })).toBe(restored);
      expect(readWorkspace(JSON.parse(JSON.stringify(restored)))).toEqual(restored);
    }), { seed: 130002, numRuns: 500 });
  });

  it('bounds history and deduplicates consecutive versions across generated action traces', () => {
    fc.assert(fc.property(fc.array(fc.integer({ min: 0, max: 50 }), { maxLength: 80 }), (edits) => {
      let workspace = emptyWorkspace();
      const oracle = [];
      for (const edit of edits) {
        const source = String(edit);
        if (oracle[0] !== source) oracle.unshift(source);
        oracle.splice(VERSION_LIMIT);
        workspace = at(workspace, { type: 'snapshot', doc: doc(source) });
        expect(workspace.versions.map((version) => version.doc.source)).toEqual(oracle);
      }
    }), { seed: 130003, numRuns: 250 });
  });
});
