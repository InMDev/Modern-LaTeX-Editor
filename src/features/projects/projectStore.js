import { createProject, validateProject } from './project';

const base = import.meta.env.BASE_URL;
const storeName = 'projects';

async function access(mode, action) {
  const db = await new Promise((resolve, reject) => {
    const request = indexedDB.open('texure-projects', 1);
    request.onupgradeneeded = () => request.result.createObjectStore(storeName);
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });
  return new Promise((resolve, reject) => {
    const tx = db.transaction(storeName, mode);
    const store = tx.objectStore(storeName);
    const manifest = store.get(base);
    let result, failure;
    manifest.onsuccess = () => {
      try { result = action(store, manifest.result); }
      catch (error) { failure = error; tx.abort(); }
    };
    tx.oncomplete = () => { db.close(); resolve(result); };
    tx.onabort = () => { db.close(); reject(failure || tx.error || new Error('Project transaction aborted.')); };
  });
}

export async function loadProject() {
  const snapshot = await access('readonly', (store, manifest) => {
    if (manifest === undefined) return { revision: 0, project: createProject('Untitled project', []) };
    if (manifest.schema !== 1 || !Number.isSafeInteger(manifest.revision) || manifest.revision < 1) {
      throw new Error('Unrecognized project storage record.');
    }
    const { name, rootPath, activePath, paths } = manifest;
    const files = paths.map(path => {
      const file = { path };
      const read = store.get([base, path]);
      read.onsuccess = () => { file.content = read.result; };
      return file;
    });
    return { revision: manifest.revision, project: { name, files, rootPath, activePath } };
  });
  validateProject(snapshot.project);
  return snapshot;
}

export function saveProject(previous, project) {
  validateProject(project);
  return access('readwrite', (store, manifest) => {
    if ((manifest?.revision ?? 0) !== previous.revision) {
      throw new Error('Another tab saved a newer project. Export this copy before reloading.');
    }
    const revision = previous.revision + 1;
    const old = new Map(previous.project.files.map(file => [file.path, file.content]));
    for (const { path, content } of project.files) {
      if (old.get(path) !== content) store.put(content, [base, path]);
      old.delete(path);
    }
    for (const path of old.keys()) store.delete([base, path]);
    store.put({ schema: 1, revision, name: project.name, rootPath: project.rootPath, activePath: project.activePath,
      paths: project.files.map(file => file.path) }, base);
    return { revision, project };
  });
}
