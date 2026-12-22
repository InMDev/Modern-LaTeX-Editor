import { readWorkspace, reviseWorkspace } from './workspace';

const storeName = 'workspaces';
const key = import.meta.env.BASE_URL;
let opening;

export class WorkspaceConflict extends Error {}

function open() {
  if (opening) return opening;
  opening = new Promise((resolve, reject) => {
    const request = indexedDB.open('texure-documents', 1);
    let blocked = false;
    request.onupgradeneeded = () => request.result.createObjectStore(storeName);
    request.onblocked = () => {
      blocked = true;
      reject(new Error('Document storage is blocked by another tab.'));
    };
    request.onerror = () => reject(request.error);
    request.onsuccess = () => {
      const db = request.result;
      if (blocked) {
        db.close();
        return;
      }
      db.onversionchange = db.onclose = () => {
        db.close();
        opening = undefined;
      };
      resolve(db);
    };
  }).catch((error) => {
    opening = undefined;
    throw error;
  });
  return opening;
}

async function access(mode, update) {
  const db = await open();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(storeName, mode);
    const store = tx.objectStore(storeName);
    const request = store.get(key);
    let result;
    let failure;
    request.onsuccess = () => {
      try {
        const current = readWorkspace(request.result);
        result = update ? update(current) : current;
        if (result !== current) store.put(result, key);
      } catch (error) {
        failure = error;
        tx.abort();
      }
    };
    tx.oncomplete = () => resolve(result);
    tx.onabort = () => reject(failure || tx.error || new Error('Document storage write aborted.'));
  });
}

export const loadWorkspace = () => access('readonly');
export const saveWorkspace = (revision, action) => access('readwrite', (current) => {
  if (revision !== current.revision) throw new WorkspaceConflict();
  return reviseWorkspace(current, action, Date.now());
});
