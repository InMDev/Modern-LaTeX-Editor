import React, { useMemo } from 'react';
import { File, Folder } from 'lucide-react';

function folder() { return { folders: new Map(), files: [] }; }

function Branch({ node, activePath, selectFile }) {
  return <ul className="space-y-0.5 text-sm">
    {[...node.folders].map(([name, child]) => <li key={name}>
      <details open><summary className="cursor-pointer break-all py-1 font-medium"><Folder size={14} className="mr-1 inline" />{name}</summary>
        <div className="ml-3 border-l pl-2"><Branch node={child} activePath={activePath} selectFile={selectFile} /></div>
      </details></li>)}
    {node.files.map(({ name, path }) => <li key={name}><button type="button" aria-label={path}
      aria-current={activePath === path ? 'page' : undefined} onClick={() => selectFile(path)}
      className="flex w-full items-center gap-1 rounded px-1.5 py-1 text-left hover:bg-slate-100 aria-[current=page]:bg-blue-100">
      <File size={14} className="shrink-0" /><span className="break-all">{name}</span>
    </button></li>)}
  </ul>;
}

export default function ProjectTree({ files, activePath, selectFile }) {
  const tree = useMemo(() => {
    const root = folder();
    for (const { path } of [...files].sort((a, b) => a.path.localeCompare(b.path))) {
      let node = root;
      const parts = path.split('/');
      const name = parts.pop();
      for (const part of parts) {
        if (!node.folders.has(part)) node.folders.set(part, folder());
        node = node.folders.get(part);
      }
      node.files.push({ path, name });
    }
    return root;
  }, [files]);
  return <nav aria-label="Project files"><Branch node={tree} activePath={activePath} selectFile={selectFile} /></nav>;
}
