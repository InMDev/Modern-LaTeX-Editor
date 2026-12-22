// @vitest-environment node
import { afterEach, beforeEach, expect, it } from 'vitest';
import { once } from 'node:events';
import { mkdtemp, rm, stat } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import * as Y from 'yjs';
import { Readable } from 'node:stream';
import { createShareServer } from '../../scripts/share-server.mjs';

const origin = 'http://127.0.0.1:5173';
const binary = 'application/octet-stream';
const servers = new Set();
let directory, base;

async function listen() {
  const server = createShareServer({ directory, origin });
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  servers.add(server);
  return 'http://127.0.0.1:' + server.address().port;
}
async function closeServers() {
  await Promise.all([...servers].map(async server => {
    const closed = once(server, 'close');
    server.close();
    server.closeIdleConnections();
    await closed;
    servers.delete(server);
  }));
}

beforeEach(async () => {
  directory = await mkdtemp(join(tmpdir(), 'texure-share-test-'));
  base = await listen();
});
afterEach(async () => {
  await closeServers();
  await rm(directory, { recursive: true, force: true });
});

const post = (url, body) => fetch(url, { method: 'POST', headers: { Origin: origin, 'Content-Type': binary }, body });
const get = (url, extra = {}) => fetch(url, { headers: { Origin: origin, ...extra } });
const body = async response => new Uint8Array(await response.arrayBuffer());
function docWith(value) {
  const doc = new Y.Doc();
  doc.getText('source').insert(0, value);
  return doc;
}
function textFrom(update) {
  const doc = new Y.Doc();
  Y.applyUpdate(doc, update);
  return doc.getText('source').toString();
}
async function create(kind, data) {
  const response = await post(base + '/' + kind, data);
  expect(response.status).toBe(201);
  return (await response.json()).id;
}

it('keeps snapshot bytes immutable across restart and honors conditional GET', async () => {
  if (process.platform !== 'win32') expect((await stat(join(directory, 'shares.sqlite3'))).mode & 0o077).toBe(0);
  const bytes = Y.encodeStateAsUpdate(docWith('Résumé'));
  const id = await create('snapshots', bytes);
  expect(id).toMatch(/^[A-Za-z0-9_-]{32}$/);
  const path = '/snapshots/' + id;
  const initial = await get(base + path);
  const tag = initial.headers.get('etag');
  expect(tag).toBeTruthy();
  expect(initial.headers.get('content-type')).toBe(binary);
  expect(initial.headers.get('access-control-expose-headers')).toMatch(/etag/i);
  expect(await body(initial)).toEqual(bytes);
  const unchanged = await get(base + path, { 'If-None-Match': '"older", W/' + tag });
  expect(unchanged.status).toBe(304);
  expect(unchanged.headers.get('etag')).toBe(tag);
  expect(await unchanged.text()).toBe('');
  expect((await post(base + path, Y.encodeStateAsUpdate(docWith('replacement')))).status).toBe(405);
  expect((await get(base + '/rooms/' + id)).status).toBe(404);
  await closeServers();
  base = await listen();
  const reopened = await get(base + path);
  expect(await body(reopened)).toEqual(bytes);
  expect(reopened.headers.get('etag')).toBe(tag);
});

it('merges concurrent updates through independent connections and preserves retries', async () => {
  const original = docWith('Root');
  const initial = Y.encodeStateAsUpdate(original);
  const id = await create('rooms', initial);
  const path = '/rooms/' + id;
  const before = (await get(base + path)).headers.get('etag');
  const writers = ['Alpha', 'Beta', 'Gamma'].map(marker => {
    const client = new Y.Doc();
    Y.applyUpdate(client, initial);
    client.getText('source').insert(0, marker);
    return Y.encodeStateAsUpdate(client, Y.encodeStateVector(original));
  });
  const second = await listen();
  const writes = await Promise.all(writers.map((data, i) => post((i % 2 ? second : base) + path, data)));
  for (const result of writes) {
    expect(result.status).toBe(200);
    expect(textFrom(await body(result))).toContain('Root');
  }
  writers.forEach(update => Y.applyUpdate(original, update));
  const latest = await get(base + path, { 'If-None-Match': before });
  expect(latest.status).toBe(200);
  expect(textFrom(await body(latest))).toBe(original.getText('source').toString());
  const after = latest.headers.get('etag');
  const repeated = await post(second + path, writers[0]);
  expect(repeated.headers.get('etag')).toBe(after);
  expect(textFrom(await body(repeated))).toBe(original.getText('source').toString());
  await closeServers();
  base = await listen();
  expect(textFrom(await body(await get(base + path)))).toBe(original.getText('source').toString());
});

it('recovers causal dependencies in all six arrival orders with duplicate deliveries and a deletion', async () => {
  const author = new Y.Doc();
  const updates = [];
  author.on('update', update => updates.push(update));
  author.getText('source').insert(0, 'Chapter');
  author.getText('source').insert(7, ' two');
  author.getText('source').delete(0, 1);
  const empty = Y.encodeStateAsUpdate(new Y.Doc());
  for (const a of [0, 1, 2]) for (const b of [0, 1, 2]) {
    if (a === b) continue;
    const path = '/rooms/' + await create('rooms', empty);
    for (const index of [a, b, 3 - a - b, b]) expect((await post(base + path, updates[index])).status).toBe(200);
    expect(textFrom(await body(await get(base + path)))).toBe('hapter two');
  }
});

it('restricts requests to the configured origin and advertises the binary and conditional headers', async () => {
  for (const headers of [{}, { Origin: 'http://localhost:5173' }, { Origin: origin + '.example' }, { Origin: 'null' }]) {
    const denied = await fetch(base + '/rooms', { method: 'OPTIONS', headers });
    expect(denied.status).toBe(403);
    expect(denied.headers.has('access-control-allow-origin')).toBe(false);
  }
  const cors = await fetch(base + '/rooms', { method: 'OPTIONS', headers: { Origin: origin,
    'Access-Control-Request-Method': 'POST', 'Access-Control-Request-Headers': 'Content-Type, If-None-Match' } });
  expect(cors.status).toBe(204);
  expect(cors.headers.get('access-control-allow-origin')).toBe(origin);
  expect(cors.headers.get('access-control-allow-headers')).toMatch(/Content-Type, If-None-Match/i);
  expect(cors.headers.get('vary')).toContain('Origin');
  expect((await get(base + '/rooms')).status).toBe(405);
  expect((await get(base + '/snapshots/no-match')).status).toBe(404);
  expect(() => createShareServer({ directory, origin: origin + '/editor' })).toThrow(/origin/);
});

it('rejects invalid and oversized inputs without altering the last committed room', async () => {
  const data = Y.encodeStateAsUpdate(docWith('kept'));
  const path = '/rooms/' + await create('rooms', data);
  const wrongType = await fetch(base + path, { method: 'POST', headers: { Origin: origin }, body: 'text' });
  expect(wrongType.status).toBe(415);
  expect((await post(base + path, new Uint8Array())).status).toBe(400);
  const maxBytes = 8 * 1024 * 1024;
  const oversize = await post(base + path, new Uint8Array(maxBytes + 1));
  expect(oversize.status).toBe(413);
  const chunked = await fetch(base + path, { method: 'POST', headers: { Origin: origin, 'Content-Type': binary },
    body: Readable.from([Buffer.alloc(maxBytes), Buffer.alloc(1)]), duplex: 'half' });
  expect(chunked.status).toBe(413);
  expect(await body(await get(base + path))).toEqual(data);
  const asset = key => {
    const doc = new Y.Doc();
    doc.getMap('assets').set(key, new Uint8Array(maxBytes / 2));
    return Y.encodeStateAsUpdate(doc);
  };
  const first = asset('first.png');
  const large = base + '/rooms/' + await create('rooms', first);
  expect((await post(large, asset('second.png'))).status).toBe(413);
  expect(Buffer.compare(await body(await get(large)), first)).toBe(0);
});

it('bounds the combined snapshot and room count even with overlapping requests', async () => {
  const update = Y.encodeStateAsUpdate(docWith('small'));
  const urls = [base + '/rooms', base + '/snapshots'];
  for (let batch = 0; batch < 32; batch++) {
    const responses = await Promise.all(Array.from({ length: 16 }, (_, i) => post(urls[i % 2], update)));
    expect(responses.every(result => result.status === 201)).toBe(true);
    await Promise.all(responses.map(response => response.text()));
  }
  const full = await Promise.all(urls.map(url => post(url, update)));
  expect(full.map(response => response.status)).toEqual([507, 507]);
}, 30_000);
