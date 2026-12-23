// @vitest-environment node
import { afterEach, expect, it, vi } from 'vitest';
import fc from 'fast-check';
import * as Y from 'yjs';
import { createProject } from '../../src/features/projects/project';
import { projectZip } from '../../src/features/projects/projectZip';
import {
  documentProject, editSharedText, encodeProject, LOCAL_EDIT, parseShare, readSharedProject,
  requestShare, serviceURL, shareBytes, SHARE_LIMIT, shareLocation, sourceOffset, textareaValue,
} from '../../src/features/sharing/sharedProject';

const file = (path, content) => ({ path, content });
const project = (content, extra = []) => createProject('Paper', [file('main.tex', content), ...extra]);
const main = doc => doc.getMap('files').get('main.tex');
const normalized = text => text.replace(/\r\n?|\n/g, '\n');

function replica(...updates) {
  const doc = new Y.Doc();
  for (const update of updates) Y.applyUpdate(doc, update, 'remote');
  return doc;
}

function* edits(source, marker) {
  for (let start = 0; start <= source.length; start++) {
    for (let end = start; end <= source.length; end++) {
      for (const insert of ['', marker]) {
        yield { start, end, insert, next: source.slice(0, start) + insert + source.slice(end) };
      }
    }
  }
}

afterEach(() => vi.unstubAllGlobals());

it('exhausts every pair of insert/delete/replace spans on two base characters, all delivery orders and replay', () => {
  const base = 'xy';
  const snapshot = encodeProject(project(base, [file('notes.tex', 'Untouched')]));
  const orderings = [[0, 1, 2], [0, 2, 1], [1, 0, 2], [1, 2, 0], [2, 0, 1], [2, 1, 0]];
  for (const left of edits(base, 'A')) for (const right of edits(base, 'B')) {
    const deltas = [snapshot];
    for (const change of [left, right]) {
      const peer = replica(snapshot);
      const vector = Y.encodeStateVector(peer);
      editSharedText(main(peer), change.next);
      deltas.push(Y.encodeStateAsUpdate(peer, vector));
      peer.destroy();
    }
    const survivors = Array.from(base).filter((_, i) =>
      [left, right].every(change => i < change.start || i >= change.end)).join('');
    const results = new Set();
    for (const sequence of orderings) {
      const peer = replica(...[...sequence, ...sequence].map(i => deltas[i]));
      const content = main(peer).toString();
      expect(content.replace(/[AB]/g, '')).toBe(survivors);
      expect([...content].filter(c => c === 'A')).toHaveLength(left.insert ? 1 : 0);
      expect([...content].filter(c => c === 'B')).toHaveLength(right.insert ? 1 : 0);
      for (const change of [left, right]) {
        if (!change.insert) continue;
        for (const survivor of survivors) {
          expect(content.indexOf(change.insert) < content.indexOf(survivor)).toBe(change.start <= base.indexOf(survivor));
        }
      }
      if (left.insert && right.insert && left.end < right.start) expect(content.indexOf('A')).toBeLessThan(content.indexOf('B'));
      if (left.insert && right.insert && right.end < left.start) expect(content.indexOf('B')).toBeLessThan(content.indexOf('A'));
      expect(readSharedProject(peer).files.find(f => f.path === 'notes.tex').content).toBe('Untouched');
      results.add(content);
      peer.destroy();
    }
    expect(results.size).toBe(1);
  }
});

it('preserves the visible Unicode edit, original line endings on undo and wire round-trip under seeded edits', () => {
  const unit = fc.constantFrom('a', 'Ω', 'é', '\u0301', '🧬', '🧪', '𐐷', '\r', '\n', '\r\n', '\\', '{', '}');
  const text = fc.array(unit, { maxLength: 25 }).map(parts => parts.join(''));
  fc.assert(fc.property(text, text, fc.nat(60), fc.nat(60), (raw, replacement, a, b) => {
    const display = normalized(raw);
    const chars = [...display];
    const start = Math.min(a, b, chars.length);
    const end = Math.min(Math.max(a, b), chars.length);
    const next = chars.slice(0, start).join('') + normalized(replacement) + chars.slice(end).join('');
    const current = replica(encodeProject(project(raw)));
    const text = main(current);
    const undo = new Y.UndoManager(text, { trackedOrigins: new Set([LOCAL_EDIT]) });
    const offsets = [0];
    for (let i = 0; i < raw.length; i++) {
      if (raw[i] === '\r' && raw[i + 1] === '\n') i++;
      offsets.push(i + 1);
    }
    expect(textareaValue(raw)).toBe(display);
    expect(offsets.map((_, i) => sourceOffset(raw, i))).toEqual(offsets);
    editSharedText(text, next);
    expect(normalized(text.toString())).toBe(next);
    const remote = replica(Y.encodeStateAsUpdate(current));
    expect(main(remote).toString()).toBe(text.toString());
    expect(undo.canUndo()).toBe(next !== display);
    undo.undo();
    expect(text.toString()).toBe(raw);
    undo.destroy();
    current.destroy();
    remote.destroy();
  }), { seed: 20261222, numRuns: 600 });
});

it('keeps two visible newlines when mixed original line endings meet at either side of an edit', () => {
  for (const [raw, next] of [['\n\r', '\n\n\n'], ['\rX\n', '\n\n'], ['\rABC\nZ', '\nX\n\nZ']]) {
    const doc = replica(encodeProject(project(raw)));
    editSharedText(main(doc), next);
    expect(normalized(main(doc).toString())).toBe(next);
    doc.destroy();
  }
});

it('undos only locally authored edits to the tracked file and propagates the inverse to collaborators', () => {
  const initial = encodeProject(project('Start 🪴 End', [file('chapter.tex', 'Chapter')]));
  const alice = replica(initial), bob = replica(initial);
  const text = main(alice);
  const undo = new Y.UndoManager(text, { trackedOrigins: new Set([LOCAL_EDIT]) });
  const bobVector = Y.encodeStateVector(bob);
  editSharedText(text, 'Start 🪴 End LOCAL');
  editSharedText(alice.getMap('files').get('chapter.tex'), 'Chapter edits');
  editSharedText(main(bob), 'REMOTE Start 🪴 End');
  Y.applyUpdate(alice, Y.encodeStateAsUpdate(bob, bobVector), 'remote');
  expect(text.toString()).toBe('REMOTE Start 🪴 End LOCAL');
  undo.undo();
  expect(text.toString()).toBe('REMOTE Start 🪴 End');
  expect(undo.canUndo()).toBe(false);
  expect(alice.getMap('files').get('chapter.tex').toString()).toBe('Chapter edits');
  Y.applyUpdate(bob, Y.encodeStateAsUpdate(alice, Y.encodeStateVector(bob)), 'remote');
  expect(readSharedProject(alice)).toEqual(readSharedProject(bob));
  undo.redo();
  expect(text.toString()).toBe('REMOTE Start 🪴 End LOCAL');
  undo.destroy(); alice.destroy(); bob.destroy();
});

it('materializes repeated image references once, preserves unrelated source bytes and exports real project assets', async () => {
  const images = {
    a: { name: 'Sheet.PNG', type: 'image/png', data: [0, 255, 42] },
    b: { name: 'photo', type: 'image/jpeg', data: [1, 2, 3] },
  };
  const fetchImage = vi.fn(async id => ({ ...images[id], blob: new Blob([new Uint8Array(images[id].data)]) }));
  const source = ['\\includegraphics[width=2cm]{texure-image:a}', '\\includegraphics {texure-image:b}', '\\includegraphics{texure-image:a}', 'Literal texure-image:a remains'].join('\r\n');
  const expected = source.replaceAll('{texure-image:a}', '{assets/image-1.png}').replace('{texure-image:b}', '{assets/image-2.jpg}');
  const converted = await documentProject('notes/project', source, fetchImage);
  expect(fetchImage.mock.calls).toEqual([['a'], ['b']]);
  expect(converted.files).toEqual([file('main.tex', expected), file('assets/image-1.png', Uint8Array.of(0, 255, 42)), file('assets/image-2.jpg', Uint8Array.of(1, 2, 3))]);
  expect(converted.name).toBe('notes-project');
  const replicaDoc = replica(encodeProject(converted));
  const restored = readSharedProject(replicaDoc);
  expect(restored).toEqual(converted);
  const bytes = Buffer.from(await projectZip(restored).arrayBuffer());
  const archived = new Map();
  for (let at = 0; bytes.readUInt32LE(at) === 0x04034b50;) {
    const size = bytes.readUInt32LE(at + 18);
    const nameLength = bytes.readUInt16LE(at + 26);
    const body = at + 30 + nameLength + bytes.readUInt16LE(at + 28);
    const path = bytes.subarray(at + 30, at + 30 + nameLength).toString('utf8');
    archived.set(path, bytes.subarray(body, body + size));
    at = body + size;
  }
  for (const { path, content } of converted.files) expect(archived.get(path)).toEqual(Buffer.from(content));
  expect(archived.size).toBe(3);
  replicaDoc.destroy();
  await expect(documentProject('Empty', source, async () => ({}))).rejects.toThrow(/missing/);
  expect((await documentProject('..', '')).name).toBe('Document');
});

it('accepts complete HTTPS and loopback links, and rejects incomplete or unsupported links and records', () => {
  const address = 'https://editor.example/path/?old=1#other';
  const id = '0123456789ABCDEFGHIJKLMNOPQRST_-';
  for (const service of ['https://service.example/prefix', 'http://localhost:5002', 'http://127.0.0.1:5002']) {
    for (const kind of ['rooms', 'snapshots']) {
      const link = shareLocation(address, service + '/', kind, id);
      expect(new URL(link).search).toBe('?mode=shared');
      expect(parseShare(link)).toEqual({ endpoint: service + '/' + kind + '/' + id, service, live: kind === 'rooms' });
    }
  }
  for (const invalid of ['', 'invalid', 'file:///tmp/test', 'http://remote.example', 'http://[::1]:5002', 'https://user@host.example', 'https://host.example/?x=1', 'https://host.example/#x']) {
    expect(() => serviceURL(invalid)).toThrow();
  }
  expect(() => shareLocation(address, 'https://example.org', 'other', id)).toThrow();
  expect(() => shareLocation(address, 'https://example.org', 'rooms', '')).toThrow();
  expect(() => parseShare(address)).toThrow();
  expect(() => encodeProject({ ...project(''), rootPath: 'missing.tex' })).toThrow();
  expect(() => encodeProject(project('', [file('asset.png', new Uint8Array(SHARE_LIMIT))]))).toThrow(/8 MiB/);
  const bad = replica(encodeProject(project('good')));
  bad.getMap('files').set('bad.tex', { value: 'wrong type' });
  expect(() => readSharedProject(bad)).toThrow(/Invalid shared file/);
  bad.destroy();
});

it('preserves bounded chunks, cancels oversized responses and propagates failed requests', async () => {
  let cancelled = false;
  const stream = new ReadableStream({
    start(controller) {
      controller.enqueue(Uint8Array.of(0, 255));
      controller.enqueue(Uint8Array.of(3));
      controller.close();
    },
  });
  expect(await shareBytes(new Response(stream))).toEqual(Uint8Array.of(0, 255, 3));
  const oversized = new ReadableStream({
    start(c) { c.enqueue(new Uint8Array(SHARE_LIMIT)); c.enqueue(Uint8Array.of(1)); },
    cancel() { cancelled = true; },
  });
  await expect(shareBytes(new Response(oversized))).rejects.toThrow(/8 MiB/);
  expect(cancelled).toBe(true);
  expect(oversized.locked).toBe(false);
  const fetch = vi.fn().mockResolvedValueOnce(new Response(null, { status: 304 })).mockResolvedValueOnce(new Response(null, { status: 503 }));
  vi.stubGlobal('fetch', fetch);
  const controller = new AbortController();
  expect((await requestShare('https://example.org', { signal: controller.signal })).status).toBe(304);
  expect(fetch.mock.calls[0][1]).toMatchObject({ mode: 'cors', credentials: 'omit', redirect: 'error', referrerPolicy: 'no-referrer', cache: 'no-store' });
  await expect(requestShare('https://example.org')).rejects.toThrow(/503/);
});

it('keeps image examples and comments local when publishing actual graphic arguments', async () => {
  const examples = String.raw`% \includegraphics{texure-image:private}
\verb|\includegraphics{texure-image:private}|
\begin{Verbatim}
\includegraphics{texure-image:private}
\end{Verbatim}
\mintinline{tex}|\includegraphics{texure-image:private}|
\\includegraphics{texure-image:private}
\includegraphics{ordinary.png}`;
  const active = '\\includegraphics*[width=2cm]% size\r\n{texure-image:figure}';
  const fetchImage = vi.fn(async () => ({ name: 'figure.png', blob: new Blob(['pixels']) }));
  const result = await documentProject('Paper', examples + '\r\n' + active, fetchImage);
  expect(fetchImage.mock.calls).toEqual([['figure']]);
  expect(result.files[0].content).toBe(examples + '\r\n' + active.replace('texure-image:figure', 'assets/image-1.png'));
});
