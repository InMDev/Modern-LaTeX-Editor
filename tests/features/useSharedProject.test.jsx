import React, { StrictMode } from 'react';
import { act, cleanup, renderHook } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import * as Y from 'yjs';
import { encodeProject, SHARE_LIMIT } from '../../src/features/sharing/sharedProject';
import { useSharedProject } from '../../src/features/sharing/useSharedProject';

const url = 'https://sharing.example/rooms/first';
const source = result => result.current.project.files[0].content;
const text = result => result.current.doc.getMap('files').get('main.tex');
const makeBytes = content => encodeProject({ name: 'Book', rootPath: 'main.tex', activePath: 'main.tex',
  files: [{ path: 'main.tex', content }] });
const asResponse = (bytes, tag = '"1"') => new Response(bytes, { headers: { ETag: tag } });
const tick = async (ms = 0) => act(async () => { await vi.advanceTimersByTimeAsync(ms); });
const mount = (endpoint = url, live = true, options) => renderHook(() => useSharedProject({ endpoint, live }), options);
function deferred() {
  let resolve;
  const promise = new Promise(done => { resolve = done; });
  return { promise, resolve };
}

function localCache() {
  const records = new Map(), open = vi.fn(), instances = [];
  const state = { records, open, instances, blocked: false, denied: false, quota: false };
  open.mockImplementation(() => {
    const db = { close: vi.fn(), createObjectStore: vi.fn(), transaction: () => {
      const tx = { abort: () => { tx.aborted = true; }, objectStore: () => ({
        get(key) {
          const read = {};
          queueMicrotask(() => {
            read.result = records.get(key);
            read.onsuccess();
            if (tx.aborted) tx.onabort(); else tx.oncomplete();
          });
          return read;
        },
        put(bytes, key) {
          if (state.quota) { tx.error = new Error('Quota exceeded'); tx.abort(); }
          else records.set(key, bytes);
        },
      }) };
      return tx;
    } };
    instances.push(db);
    const request = { result: db };
    queueMicrotask(() => {
      if (state.blocked) { request.onblocked(); request.onsuccess(); }
      else if (state.denied) { request.error = new Error('Denied'); request.onerror(); }
      else { request.onupgradeneeded(); request.onsuccess(); }
    });
    return request;
  });
  vi.stubGlobal('indexedDB', { open });
  return state;
}

function relay(initial = 'Root') {
  const rooms = new Map();
  const network = vi.fn(async (endpoint, options) => {
    let row = rooms.get(endpoint);
    if (!row) {
      row = { doc: new Y.Doc(), revision: 1 };
      Y.applyUpdate(row.doc, makeBytes(initial));
      rooms.set(endpoint, row);
    }
    if (options.method === 'POST') { Y.applyUpdate(row.doc, options.body); row.revision++; }
    const tag = '"' + row.revision + '"';
    if (options.headers['If-None-Match'] === tag) return new Response(null, { status: 304 });
    return asResponse(Y.encodeStateAsUpdate(row.doc), tag);
  });
  vi.stubGlobal('fetch', network);
  return { network, rooms, posts: () => network.mock.calls.filter(([, options]) => options.method === 'POST') };
}

beforeEach(() => vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] }));
afterEach(() => { cleanup(); vi.useRealTimers(); vi.unstubAllGlobals(); });

it('retains edits and delete sets absent from a stale acknowledgement and bounds retry/poll frequency', async () => {
  localCache();
  const { network, rooms, posts } = relay();
  const { result } = mount();
  await tick();
  expect(result.current.status).toBe('Synced');
  const before = Y.encodeStateAsUpdate(rooms.get(url).doc);
  const late = deferred();
  network.mockImplementationOnce(() => late.promise);
  act(() => text(result).insert(4, ' first'));
  await tick(150);
  act(() => { text(result).delete(0, 1); text(result).insert(0, 'B'); });
  await tick(6000);
  expect(network).toHaveBeenCalledTimes(2);
  await act(async () => late.resolve(asResponse(before)));
  expect(source(result)).toBe('Boot first');
  expect(result.current.status).toBe('Waiting to sync');
  await tick(900);
  expect(result.current.status).toBe('Synced');
  expect(rooms.get(url).doc.getMap('files').get('main.tex').toString()).toBe('Boot first');
  await tick(3600);
  expect(posts()).toHaveLength(2);
  expect(network.mock.calls.at(-1)[1].headers['If-None-Match']).toBe('"2"');
});

it('reads back a committed POST whose acknowledgement was lost without sending it twice', async () => {
  localCache();
  const { network, rooms, posts } = relay();
  const { result } = mount();
  await tick();
  network.mockImplementationOnce(async (_url, options) => {
    const room = rooms.get(url);
    Y.applyUpdate(room.doc, options.body); room.revision++;
    throw new Error('Connection interrupted');
  });
  act(() => text(result).delete(1, 2));
  await tick(150);
  expect(result.current.status).toMatch(/Offline/);
  act(() => window.dispatchEvent(new Event('online')));
  await tick();
  expect(result.current.status).toBe('Synced');
  expect(source(result)).toBe('Rt');
  expect(posts()).toHaveLength(1);
  expect(network.mock.calls.at(-1)[1].headers).toEqual({});
});

it('recovers edits from two offline instances without overwriting a different room, then publishes once', async () => {
  const cache = localCache();
  const { network, posts } = relay();
  const a = mount(), b = mount(), other = mount(url + '-other');
  await tick();
  const untouched = cache.records.get(url + '-other');
  act(() => { text(a.result).insert(0, 'A'); text(b.result).delete(2, 1); });
  await tick();
  a.unmount(); b.unmount(); other.unmount();
  network.mockRejectedValueOnce(new Error('Disconnected'));
  const restored = mount();
  await tick();
  expect(source(restored.result)).toBe('ARot');
  expect(restored.result.current.status).toMatch(/Offline/);
  act(() => window.dispatchEvent(new Event('online')));
  await tick();
  await tick(150);
  expect(source(restored.result)).toBe('ARot');
  expect(restored.result.current.status).toBe('Synced');
  expect(posts()).toHaveLength(1);
  expect(cache.records.get(url + '-other')).toEqual(untouched);
  restored.unmount();
  const again = mount();
  await tick();
  await tick(2000);
  expect(again.result.current.status).toBe('Synced');
  expect(posts()).toHaveLength(1);
});

it('strict mounts open one connection, and snapshot visits never publish or poll', async () => {
  const cache = localCache();
  const { network, posts } = relay();
  const options = { wrapper: ({ children }) => <StrictMode>{children}</StrictMode> };
  const room = mount(url, true, options);
  await tick();
  expect(cache.open).toHaveBeenCalledTimes(1);
  expect(network).toHaveBeenCalledTimes(1);
  room.unmount();
  const snapshot = mount(url + '/copy', false, options);
  await tick();
  await tick(5000);
  expect(snapshot.result.current.status).toBe('Read-only snapshot');
  expect(cache.open).toHaveBeenCalledTimes(1);
  expect(network).toHaveBeenCalledTimes(2);
  expect(posts()).toEqual([]);
});

it('aborts a superseded request and immediately hides the previous room on endpoint changes', async () => {
  localCache();
  const { network } = relay();
  const delayed = deferred();
  const { result, rerender } = renderHook(({ endpoint }) => useSharedProject({ endpoint, live: true }),
    { initialProps: { endpoint: url } });
  await tick();
  network.mockImplementationOnce(() => delayed.promise);
  await tick(900);
  const signal = network.mock.calls.at(-1)[1].signal;
  rerender({ endpoint: url + '-other' });
  expect(result.current.project).toBeUndefined();
  expect(signal.aborted).toBe(true);
  await tick();
  const newDoc = result.current.doc;
  await act(async () => delayed.resolve(asResponse(makeBytes('Wrong room'))));
  expect(result.current.doc).toBe(newDoc);
  expect(source(result)).toBe('Root');
});

it.each(['denied', 'blocked', 'quota'])('keeps the editor and relay usable when browser storage is %s', async failure => {
  const cache = localCache();
  cache[failure] = true;
  const { rooms } = relay();
  const { result } = mount();
  await tick();
  expect(result.current.status).toMatch(/Synced.*recovery unavailable/i);
  act(() => text(result).insert(0, 'Local '));
  await tick(150);
  expect(source(result)).toBe('Local Root');
  expect(rooms.get(url).doc.getMap('files').get('main.tex').toString()).toBe('Local Root');
  expect(result.current.status).toMatch(/Synced.*recovery unavailable/i);
  if (failure === 'blocked') expect(cache.instances[0].close).toHaveBeenCalled();
});

it('retains the last valid project on an oversize stream or malformed project and retries', async () => {
  localCache();
  const { network } = relay();
  const { result } = mount();
  await tick();
  const invalid = new Y.Doc();
  invalid.getMap('project').set('name', 'Invalid');
  network.mockResolvedValueOnce(asResponse(Y.encodeStateAsUpdate(invalid)));
  await tick(900);
  expect(result.current.status).toMatch(/Offline/);
  expect(source(result)).toBe('Root');
  let cancelled = false;
  const stream = new ReadableStream({ start(controller) { controller.enqueue(new Uint8Array(SHARE_LIMIT + 1)); },
    cancel() { cancelled = true; } });
  network.mockResolvedValueOnce(new Response(stream));
  await tick(2000);
  expect(result.current.status).toMatch(/Offline.*8 MiB/);
  expect(cancelled).toBe(true);
  await tick(2000);
  expect(result.current.status).toBe('Synced');
});

it('rejects missing initial snapshot data without opening a cache or retrying silently', async () => {
  const cache = localCache();
  const { network } = relay();
  network.mockResolvedValueOnce(new Response(null, { status: 304 }));
  const { result } = mount(url, false);
  await tick();
  expect(result.current.status).toMatch(/Unable to open snapshot.*initial/);
  expect(result.current.project).toBeNull();
  await tick(10_000);
  expect(network).toHaveBeenCalledTimes(1);
  expect(cache.open).not.toHaveBeenCalled();
});
