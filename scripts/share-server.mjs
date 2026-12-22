#!/usr/bin/env node
import { createServer } from 'node:http';
import { closeSync, mkdirSync, openSync } from 'node:fs';
import { homedir } from 'node:os';
import { join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { randomBytes } from 'node:crypto';
import { DatabaseSync } from 'node:sqlite';
import * as Y from 'yjs';

const maxBytes = 8 * 1024 * 1024;
const maxRecords = 512;
const binary = 'application/octet-stream';

class RequestError extends Error {
  constructor(status, message) { super(message); this.status = status; }
}

async function readUpdate(req) {
  if ((req.headers['content-type'] || '').split(';')[0].trim().toLowerCase() !== binary) {
    throw new RequestError(415, 'Send an application/octet-stream Yjs update.');
  }
  if (Number(req.headers['content-length']) > maxBytes) throw new RequestError(413, 'Update exceeds 8 MiB.');
  const chunks = [];
  let length = 0;
  for await (const chunk of req.iterator({ destroyOnReturn: false })) {
    length += chunk.length;
    if (length > maxBytes) throw new RequestError(413, 'Update exceeds 8 MiB.');
    chunks.push(chunk);
  }
  const bytes = Buffer.concat(chunks, length);
  try { Y.decodeUpdate(bytes); }
  catch { throw new RequestError(400, 'Invalid Yjs update.'); }
  return bytes;
}

export function createShareServer({ directory, origin }) {
  const editor = new URL(origin);
  if (!['http:', 'https:'].includes(editor.protocol) || editor.username || editor.password ||
      editor.pathname !== '/' || editor.search || editor.hash) throw new Error('Configure one HTTP(S) editor origin.');
  mkdirSync(directory, { recursive: true, mode: 0o700 });
  const databasePath = join(directory, 'shares.sqlite3');
  closeSync(openSync(databasePath, 'a', 0o600));
  const db = new DatabaseSync(databasePath);
  db.exec('PRAGMA busy_timeout=5000; PRAGMA journal_mode=WAL; PRAGMA synchronous=FULL; ' +
    'CREATE TABLE IF NOT EXISTS shares (id TEXT PRIMARY KEY, kind TEXT NOT NULL, revision INTEGER NOT NULL, data BLOB NOT NULL)');
  const read = db.prepare('SELECT data, revision FROM shares WHERE id=? AND kind=?');
  const count = db.prepare('SELECT count(*) AS total FROM shares');
  const insert = db.prepare('INSERT INTO shares VALUES (?, ?, 1, ?)');
  const update = db.prepare('UPDATE shares SET data=?, revision=revision+1 WHERE id=?');

  function transaction(action) {
    db.exec('BEGIN IMMEDIATE');
    try {
      const result = action();
      db.exec('COMMIT');
      return result;
    } catch (error) { db.exec('ROLLBACK'); throw error; }
  }
  function record(id, kind) {
    const row = read.get(id, kind);
    if (!row) throw new RequestError(404, 'Share not found.');
    return row;
  }

  const server = createServer(async (req, res) => {
    res.setHeader('Vary', 'Origin');
    res.setHeader('Cache-Control', 'no-store');
    res.setHeader('X-Content-Type-Options', 'nosniff');
    try {
      // Browsers omit Origin on same-origin GET. Fetch Metadata and Host identify that case.
      const localRead = !req.headers.origin && req.method === 'GET' &&
        req.headers['sec-fetch-site'] === 'same-origin' && req.headers.host === editor.host;
      if (req.headers.origin !== editor.origin && !localRead) throw new RequestError(403, 'Editor origin is not allowed.');
      res.setHeader('Access-Control-Allow-Origin', editor.origin);
      res.setHeader('Access-Control-Expose-Headers', 'ETag');
      const route = /^\/(snapshots|rooms)(?:\/([a-zA-Z0-9_-]{32}))?$/.exec(req.url);
      if (!route) throw new RequestError(404, 'Share not found.');
      const [, kind, id] = route;
      const methods = id ? (kind === 'rooms' ? ['GET', 'POST'] : ['GET']) : ['POST'];
      if (req.method === 'OPTIONS') {
        res.setHeader('Access-Control-Allow-Methods', methods.join(', '));
        res.setHeader('Access-Control-Allow-Headers', 'Content-Type, If-None-Match');
        res.writeHead(204).end();
        return;
      }
      if (!methods.includes(req.method)) {
        res.setHeader('Allow', [...methods, 'OPTIONS'].join(', '));
        throw new RequestError(405, 'Method not allowed.');
      }
      let row;
      if (req.method === 'GET') {
        row = record(id, kind);
      } else {
        const bytes = await readUpdate(req);
        if (!id) {
          const newId = transaction(() => {
            if (count.get().total >= maxRecords) throw new RequestError(507, 'Share storage is full.');
            const key = randomBytes(24).toString('base64url');
            insert.run(key, kind, bytes);
            return key;
          });
          res.writeHead(201, { 'Content-Type': 'application/json' }).end(JSON.stringify({ id: newId }));
          return;
        }
        row = transaction(() => {
          const current = record(id, kind);
          const merged = Y.mergeUpdates([current.data, bytes]);
          if (merged.byteLength > maxBytes) throw new RequestError(413, 'Room exceeds 8 MiB.');
          if (Buffer.compare(current.data, merged) === 0) return current;
          update.run(merged, id);
          return { data: merged, revision: current.revision + 1 };
        });
      }
      const etag = '"' + id + '-' + row.revision + '"';
      res.setHeader('ETag', etag);
      const validators = (req.headers['if-none-match'] || '').split(',').map(value => value.trim().replace(/^W\//, ''));
      if (req.method === 'GET' && (validators.includes(etag) || validators.includes('*'))) {
        res.writeHead(304).end();
      } else {
        res.writeHead(200, { 'Content-Type': binary }).end(row.data);
      }
    } catch (error) {
      req.resume();
      res.writeHead(error.status || 500, { 'Content-Type': 'text/plain; charset=utf-8' })
        .end(error instanceof RequestError ? error.message : 'Share storage is unavailable.');
    }
  });
  server.once('close', () => db.close());
  return server;
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  const port = Number(process.env.TEXURE_SHARE_PORT || '8787');
  if (!Number.isInteger(port) || port < 1 || port > 65535) throw new Error('Invalid TEXURE_SHARE_PORT.');
  const origin = process.env.TEXURE_SHARE_ORIGIN || 'http://localhost:5173';
  const directory = process.env.TEXURE_SHARE_DIR || join(homedir(), '.texure', 'share');
  createShareServer({ directory, origin }).listen(port, '127.0.0.1', () => {
    console.log('Texure share relay listening on http://127.0.0.1:' + port);
  });
}
