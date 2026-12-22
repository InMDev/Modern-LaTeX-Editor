import { useEffect, useState } from 'react';
import * as Y from 'yjs';
import { readSharedProject, requestShare, SHARE_LIMIT, shareBytes } from './sharedProject';

const opening = 'Opening shared project…';

function openCache() {
  return new Promise((resolve, reject) => {
    const request = indexedDB.open('texure-shared-rooms', 1);
    let blocked = false;
    request.onupgradeneeded = () => request.result.createObjectStore('rooms');
    request.onerror = () => reject(request.error);
    request.onblocked = () => { blocked = true; reject(new Error('Storage is blocked.')); };
    request.onsuccess = () => { if (blocked) request.result.close(); else resolve(request.result); };
  });
}

// Merge inside one read/write transaction so simultaneous tabs retain both offline edits.
function cachedUpdate(db, endpoint, update) {
  return new Promise((resolve, reject) => {
    const tx = db.transaction('rooms', update ? 'readwrite' : 'readonly');
    const store = tx.objectStore('rooms');
    const read = store.get(endpoint);
    let bytes, failure;
    read.onsuccess = () => {
      try {
        bytes = read.result;
        if (bytes && (!(bytes instanceof Uint8Array) || bytes.length > SHARE_LIMIT)) throw new Error('Invalid room cache.');
        if (!update) return;
        const merged = bytes ? Y.mergeUpdates([bytes, update]) : update;
        if (merged.length > SHARE_LIMIT) throw new Error('Room exceeds the local storage limit.');
        store.put(merged, endpoint);
      } catch (error) { failure = error; tx.abort(); }
    };
    tx.oncomplete = () => resolve(bytes);
    tx.onabort = () => reject(failure || tx.error || new Error('Room storage transaction aborted.'));
  });
}

function checkedSnapshot(bytes) {
  const replica = new Y.Doc();
  try {
    Y.applyUpdate(replica, bytes);
    readSharedProject(replica);
    return Y.snapshot(replica);
  } finally { replica.destroy(); }
}

export function useSharedProject({ endpoint, live }) {
  const [state, setState] = useState(null);
  useEffect(() => {
    const doc = new Y.Doc();
    const controller = new AbortController();
    const { signal } = controller;
    let cache, memoryOnly = false, timer, syncing = false, etag, acknowledged;
    let project = null, dirty = false, status = opening;

    function publish(next = status) {
      status = next;
      if (signal.aborted) return;
      const value = { endpoint, live, doc, project, status: next + (memoryOnly ? ' · Browser recovery unavailable. Edits are in this tab.' : '') };
      setState(previous => previous?.doc === doc && previous.project === value.project && previous.status === value.status ? previous : value);
    }
    function schedule(delay) {
      clearTimeout(timer);
      if (!signal.aborted) timer = setTimeout(sync, delay);
    }
    function storageFailed() {
      cache?.close();
      cache = null;
      memoryOnly = true;
      publish();
    }
    function save(bytes) {
      if (cache) void cachedUpdate(cache, endpoint, bytes).catch(storageFailed);
    }
    function onUpdate(bytes, origin) {
      if (signal.aborted) return;
      project = readSharedProject(doc);
      if (!live) return;
      if (origin !== 'cache') save(bytes);
      if (origin !== 'relay') {
        dirty = !acknowledged || !Y.equalSnapshots(acknowledged, Y.snapshot(doc));
        if (dirty) {
          publish(origin === 'cache' && !acknowledged ? status : 'Waiting to sync');
          if (!syncing && (origin !== 'cache' || acknowledged)) schedule(150);
        }
      }
    }
    async function recover() {
      let db;
      try {
        db = await openCache();
        if (signal.aborted) { db.close(); return; }
        const bytes = await cachedUpdate(db, endpoint);
        if (signal.aborted) { db.close(); return; }
        const receivedWhileOpening = project !== null;
        if (bytes) {
          checkedSnapshot(bytes);
          Y.applyUpdate(doc, bytes, 'cache');
        }
        cache = db;
        db.onclose = db.onversionchange = storageFailed;
        // The relay or the user may have edited the document while IndexedDB was opening.
        if (receivedWhileOpening) save(Y.encodeStateAsUpdate(doc));
      } catch {
        db?.close();
        storageFailed();
      }
    }
    async function sync() {
      if (syncing || signal.aborted) return;
      syncing = true;
      const send = live && dirty && acknowledged;
      let delay = 900;
      try {
        const options = { signal, headers: etag ? { 'If-None-Match': etag } : {} };
        if (send) {
          const body = Y.encodeStateAsUpdate(doc, Y.encodeStateVector(acknowledged.sv));
          if (body.length > SHARE_LIMIT) throw new Error('Shared project exceeds 8 MiB.');
          Object.assign(options, { method: 'POST', headers: { 'Content-Type': 'application/octet-stream' }, body });
        }
        const response = await requestShare(endpoint, options);
        if (signal.aborted) return;
        if (response.status !== 304) {
          const bytes = await shareBytes(response);
          if (signal.aborted) return;
          acknowledged = checkedSnapshot(bytes);
          Y.applyUpdate(doc, bytes, 'relay');
          etag = response.headers.get('ETag');
        } else if (!acknowledged) throw new Error('The service omitted the initial room state.');
        // State vectors alone omit deletions. Compare the returned delete set as well as every clock.
        dirty = live && !Y.equalSnapshots(acknowledged, Y.snapshot(doc));
        publish(live ? (dirty ? 'Waiting to sync' : 'Synced') : 'Read-only snapshot');
        if (dirty && !send) delay = 150;
      } catch (error) {
        // A POST may have committed before the connection failed. Read back before publishing again.
        acknowledged = null; etag = null;
        publish((live ? 'Offline · ' : 'Unable to open snapshot · ') + error.message);
        delay = 2000;
      } finally {
        syncing = false;
        if (live) schedule(delay);
      }
    }
    doc.on('update', onUpdate);
    const online = () => { if (!syncing) schedule(0); };
    if (live) window.addEventListener('online', online);
    // StrictMode cleans up its first mount before the microtask starts network or storage work.
    void Promise.resolve().then(() => {
      if (signal.aborted) return;
      if (live) void recover();
      void sync();
    });
    return () => {
      controller.abort(); clearTimeout(timer);
      window.removeEventListener('online', online);
      cache?.close();
      doc.destroy();
    };
  }, [endpoint, live]);
  return state?.endpoint === endpoint && state.live === live ? state : { status: opening };
}
