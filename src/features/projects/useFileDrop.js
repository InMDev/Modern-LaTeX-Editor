import { useEffect, useRef, useState } from 'react';
import { isClutter } from './project';

const MOVED = 'application/x-texure-path';
const MOST = 2000;

export function startFileDrag(event, path) {
  event.dataTransfer.setData(MOVED, path);
  event.dataTransfer.effectAllowed = 'move';
}

// The files and the content of folders in a drop, with their paths. `folder` is the name when that was a single folder.
export async function droppedFiles(dataTransfer) {
  // The browser empties the list when the drop event is over, so nothing can be awaited before this.
  const dropped = Array.from(dataTransfer.items).filter(item => item.kind === 'file')
    .map(item => item.webkitGetAsEntry?.() ?? item.getAsFile()).filter(Boolean);
  const files = [];
  async function collect(item, path) {
    if (isClutter(path)) return;
    if (item.isDirectory) {
      const reader = item.createReader();
      for (;;) {
        // One call returns only the next part of a large folder.
        const part = await new Promise((resolve, reject) => reader.readEntries(resolve, reject));
        if (!part.length) return;
        for (const child of part) await collect(child, path + '/' + child.name);
      }
    }
    if (files.length === MOST) throw new Error('This is more than ' + MOST + ' files. Drop only the folder of your LaTeX document.');
    files.push({ path, file: item.isFile ? await new Promise((resolve, reject) => item.file(resolve, reject)) : item });
  }
  for (const item of dropped) await collect(item, item.name);
  return { files, folder: dropped.length === 1 && dropped[0].isDirectory ? dropped[0].name : null };
}

// Files can be dropped anywhere in the window, and on a folder of the sidebar to put them there. Files of the project
// move between folders the same way. Returns the folder under the pointer during a drag: '' for the top, null for none.
export function useFileDrop({ onFiles, onMove }) {
  const [target, setTarget] = useState(null);
  const latest = useRef(null);
  latest.current = { onFiles, onMove };
  useEffect(() => {
    let timer;
    // Null when the drag has nothing for the project, or when the page under the pointer takes it itself.
    function read(event) {
      const types = event.dataTransfer?.types ?? [];
      const move = types.includes(MOVED);
      if (event.defaultPrevented || (!move && !types.includes('Files'))) return null;
      // Without this the browser leaves the editor to open the dropped file.
      event.preventDefault();
      const folder = event.target.closest?.('[data-folder]')?.dataset.folder;
      return document.querySelector('dialog[open]') || (move && folder === undefined) ? { refused: true } : { move, folder: folder ?? '' };
    }
    function over(event) {
      const drag = read(event);
      if (drag) event.dataTransfer.dropEffect = drag.refused ? 'none' : drag.move ? 'move' : 'copy';
      setTarget(drag?.folder ?? null);
      // This event repeats during a drag. Browsers disagree on the events of a drag that is given up or leaves the window.
      clearTimeout(timer);
      timer = setTimeout(() => setTarget(null), 500);
    }
    function drop(event) {
      const drag = read(event);
      clearTimeout(timer);
      setTarget(null);
      if (!drag || drag.refused) return;
      if (drag.move) latest.current.onMove(event.dataTransfer.getData(MOVED), drag.folder);
      else latest.current.onFiles(event.dataTransfer, drag.folder);
    }
    window.addEventListener('dragover', over);
    window.addEventListener('drop', drop);
    return () => {
      clearTimeout(timer);
      window.removeEventListener('dragover', over);
      window.removeEventListener('drop', drop);
    };
  }, []);
  return target;
}
