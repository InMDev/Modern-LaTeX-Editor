import * as Y from 'yjs';
import { createProject, validateProject } from '../projects/project';
import { getImageRecord } from '../../lib/idb';
import { embeddedImageReferences } from '../../lib/customLatex';

export const LOCAL_EDIT = Symbol('local edit');
export const SHARE_LIMIT = 8 * 1024 * 1024;

export function serviceURL(input) {
  const url = new URL(input);
  const local = ['localhost', '127.0.0.1', '[::1]'].includes(url.hostname);
  if ((url.protocol !== 'https:' && !(local && url.protocol === 'http:')) ||
      url.username || url.password || url.search || url.hash) {
    throw new Error('Enter an HTTPS service URL, or use HTTP on localhost.');
  }
  return url.href.replace(/\/+$/, '');
}

export function shareLocation(address, service, kind, id) {
  if (!['rooms', 'snapshots'].includes(kind) || !/^[A-Za-z0-9_-]{32}$/.test(id)) throw new Error('Invalid share link.');
  const url = new URL(address);
  url.search = '?mode=shared';
  url.hash = new URLSearchParams({ service: serviceURL(service), kind, id }).toString();
  return url.href;
}

export function parseShare(address) {
  const args = new URLSearchParams(new URL(address).hash.slice(1));
  const kind = args.get('kind'), id = args.get('id');
  const service = serviceURL(args.get('service'));
  shareLocation(address, service, kind, id);
  return { endpoint: service + '/' + kind + '/' + id, service, live: kind === 'rooms' };
}

export function encodeProject(project) {
  validateProject(project);
  const doc = new Y.Doc();
  try {
    const meta = doc.getMap('project'), files = doc.getMap('files');
    doc.transact(() => {
      for (const key of ['name', 'rootPath', 'activePath']) meta.set(key, project[key]);
      for (const { path, content } of project.files) files.set(path, typeof content === 'string' ? new Y.Text(content) : content);
    });
    const update = Y.encodeStateAsUpdate(doc);
    if (update.length > SHARE_LIMIT) throw new Error('Shared projects must fit within 8 MiB.');
    return update;
  } finally { doc.destroy(); }
}

export function readSharedProject(doc) {
  const meta = doc.getMap('project');
  const files = Array.from(doc.getMap('files'), ([path, value]) => {
    if (!(value instanceof Y.Text || value instanceof Uint8Array)) throw new Error('Invalid shared file.');
    return { path, content: value instanceof Y.Text ? value.toString() : value };
  });
  return validateProject({ name: meta.get('name'), rootPath: meta.get('rootPath'), activePath: meta.get('activePath'), files });
}

export async function documentProject(name, source, loadImage = getImageRecord) {
  const files = [], paths = new Map();
  const references = Array.from(embeddedImageReferences(source));
  for (const { id } of references) {
    if (paths.has(id)) continue;
    const record = await loadImage(id);
    if (!record?.blob) throw new Error('A referenced image is missing from this browser. Insert it again and retry.');
    const ext = /\.(png|jpe?g|gif|bmp|webp|pdf|svg)$/i.exec(record.name)?.[1] ||
      ({ 'image/png': 'png', 'image/jpeg': 'jpg', 'image/gif': 'gif', 'image/webp': 'webp', 'image/svg+xml': 'svg' })[record.type] || 'bin';
    const path = 'assets/image-' + (files.length + 1) + '.' + ext.toLowerCase();
    paths.set(id, path);
    files.push({ path, content: new Uint8Array(await record.blob.arrayBuffer()) });
  }
  let cursor = 0, content = '';
  for (const { start, end, id } of references) {
    content += source.slice(cursor, start) + paths.get(id);
    cursor = end;
  }
  content += source.slice(cursor);
  const safeName = name.replace(/[/\\:\p{Cc}]/gu, '-').trim();
  return createProject(!safeName || /^\.{1,2}$/.test(safeName) ? 'Document' : safeName, [{ path: 'main.tex', content }, ...files]);
}

export const textareaValue = source => source.replace(/\r\n?/g, '\n');
export function sourceOffset(raw, viewOffset) {
  let rawOffset = 0;
  for (let i = 0; i < viewOffset && rawOffset < raw.length; i++, rawOffset++) {
    if (raw[rawOffset] === '\r' && raw[rawOffset + 1] === '\n') rawOffset++;
  }
  return rawOffset;
}

// The DOM normalizes line endings. Map its edit back into the original file before transacting.
export function editSharedText(text, next) {
  const raw = text.toString(), before = textareaValue(raw);
  if (before === next) return;
  let start = 0, suffix = 0;
  while (start < before.length && start < next.length && before[start] === next[start]) start++;
  if (start && /[\uD800-\uDBFF]/.test(before[start - 1])) start--;
  while (suffix < before.length - start && suffix < next.length - start &&
    before[before.length - 1 - suffix] === next[next.length - 1 - suffix]) suffix++;
  if (suffix && /[\uDC00-\uDFFF]/.test(before[before.length - suffix])) suffix--;
  const from = sourceOffset(raw, start), to = sourceOffset(raw, before.length - suffix);
  let inserted = next.slice(start, next.length - suffix).replace(/\n/g, raw.match(/\r\n?|\n/)?.[0] || '\n');
  // A retained CR next to a new or retained LF must still represent two textarea line breaks.
  if (raw[from - 1] === '\r' && (inserted[0] ?? raw[to]) === '\n') inserted = '\n' + inserted;
  if (inserted.endsWith('\r') && raw[to] === '\n') inserted += '\n';
  text.doc.transact(() => {
    if (to > from) text.delete(from, to - from);
    if (inserted) text.insert(from, inserted);
  }, LOCAL_EDIT);
}

export async function requestShare(endpoint, options = {}) {
  const response = await fetch(endpoint, {
    ...options, mode: 'cors', credentials: 'omit', redirect: 'error', referrerPolicy: 'no-referrer',
    cache: 'no-store', signal: options.signal ? AbortSignal.any([options.signal, AbortSignal.timeout(15000)]) : AbortSignal.timeout(15000),
  });
  if (!response.ok && response.status !== 304) throw new Error('Sharing service returned HTTP ' + response.status + '.');
  return response;
}

export async function shareBytes(response) {
  const reader = response.body.getReader();
  const chunks = [];
  let size = 0;
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      size += value.length;
      if (size > SHARE_LIMIT) { await reader.cancel(); throw new Error('Shared project exceeds 8 MiB.'); }
      chunks.push(value);
    }
  } finally { reader.releaseLock(); }
  const bytes = new Uint8Array(size);
  let offset = 0;
  for (const chunk of chunks) { bytes.set(chunk, offset); offset += chunk.length; }
  return bytes;
}
