import React, { useEffect, useId, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { ChevronRight, File, FileImage, FilePlus, FileText, Folder, PencilLine, Trash2 } from 'lucide-react';
import { namedPath } from './project';
import { startFileDrag } from './useFileDrop';

const action = 'inline-flex h-6 w-6 items-center justify-center rounded text-slate-600 hover:bg-slate-200 hover:text-slate-900 focus-visible:outline focus-visible:outline-2 focus-visible:outline-blue-600';
const emptyFolder = path => ({ path, folders: new Map(), files: [] });
const rowsOf = list => [...list.querySelectorAll('[data-path]')];
const parentOf = path => path.slice(0, Math.max(0, path.lastIndexOf('/')));

function FileIcon({ name }) {
  const Icon = /\.(tex|bib|sty|cls)$/i.test(name) ? FileText : /\.(png|jpe?g|gif|bmp|webp|pdf)$/i.test(name) ? FileImage : File;
  return <Icon size={14} aria-hidden="true" className="shrink-0 text-slate-500" />;
}

// The name of a new or renamed file, typed in the list. `onSubmit` throws when the name cannot be used, and returns true
// when it moves the focus itself. `onClose` gets the path to focus: '' for none in particular, null to leave the focus.
function NameField({ label, initial = '', folder, extension, creates, onSubmit, onClose }) {
  const [name, setName] = useState(initial);
  const [error, setError] = useState('');
  const input = useRef(null);
  const closed = useRef(false);
  const pressed = useRef(false);
  const hint = useId();
  const path = name.trim() ? namedPath(name, folder, extension) : '';
  const before = creates ? folder : (folder && folder + '/') + initial;
  useLayoutEffect(() => {
    input.current.focus();
    input.current.setSelectionRange(0, initial.lastIndexOf('.') > 0 ? initial.lastIndexOf('.') : initial.length);
    input.current.scrollIntoView?.({ block: 'nearest' });
  }, []);
  useEffect(() => {
    const press = () => { pressed.current = true; };
    const release = () => { pressed.current = false; };
    addEventListener('pointerdown', press, true);
    addEventListener('pointerup', release, true);
    addEventListener('pointercancel', release, true);
    return () => {
      removeEventListener('pointerdown', press, true);
      removeEventListener('pointerup', release, true);
      removeEventListener('pointercancel', release, true);
    };
  }, []);
  function leave() {
    if (document.activeElement === input.current) return; // Another window or browser tab is in front.
    if (!pressed.current) return commit(true);
    // The rows below move up when the field goes, so it stays until the press has reached its row.
    const settle = () => {
      removeEventListener('click', settle, true);
      commit(true);
    };
    addEventListener('click', settle, true);
    addEventListener('pointerup', () => setTimeout(settle), { capture: true, once: true });
    addEventListener('pointercancel', settle, { capture: true, once: true });
  }
  function close(focus) {
    closed.current = true;
    onClose(focus);
  }
  function commit(left) {
    if (closed.current) return;
    if (!path || path === before) return close(left ? null : before);
    try {
      const moved = onSubmit(path);
      close(left || moved ? null : path);
    } catch (error) {
      if (left) close(null);
      else setError(error.message);
    }
  }
  return <div className="px-1 py-0.5">
    <input ref={input} aria-label={label} aria-invalid={error ? true : undefined} aria-describedby={hint} value={name}
      placeholder={creates ? 'intro.tex' : undefined} spellCheck={false} autoComplete="off" autoCapitalize="off"
      className="w-full rounded border border-blue-600 bg-white px-1.5 py-0.5 text-sm outline-none aria-[invalid]:border-red-600"
      onChange={event => { setName(event.target.value); setError(''); }}
      onKeyDown={event => {
        event.stopPropagation();
        if (event.nativeEvent.isComposing || event.keyCode === 229) return;
        if (event.key === 'Enter') { event.preventDefault(); commit(false); }
        if (event.key === 'Escape') { event.preventDefault(); close(before); }
      }}
      onBlur={leave} />
    <p id={hint} role={error ? 'alert' : undefined} className={'break-words px-0.5 pt-0.5 text-[11px] ' + (error ? 'text-red-700' : 'text-slate-600')}>
      {error || (path && path !== before ? (creates ? 'Enter creates ' : 'New path: ') + path : 'Use / for folders, as in chapters/intro.tex')}
    </p>
  </div>;
}

// `editing` is { create: folder } or { rename: path }. `dropFolder` is the folder that a drag is over.
export default function ProjectTree({ files, activePath, rootPath, selectFile, editing, setEditing, onCreate, onMove, onDelete, dropFolder }) {
  const [closed, setClosed] = useState(() => new Set());
  const list = useRef(null);
  const focusOn = useRef(null);
  const tree = useMemo(() => {
    const root = emptyFolder('');
    for (const { path } of [...files].sort((a, b) => a.path.localeCompare(b.path))) {
      let node = root;
      const parts = path.split('/');
      const name = parts.pop();
      for (const part of parts) {
        if (!node.folders.has(part)) node.folders.set(part, emptyFolder((node.path && node.path + '/') + part));
        node = node.folders.get(part);
      }
      node.files.push({ path, name });
    }
    return root;
  }, [files]);
  useEffect(() => {
    if (focusOn.current === null) return;
    const rows = rowsOf(list.current);
    (rows.find(row => row.dataset.path === focusOn.current) ?? rows.find(row => row.dataset.path === activePath) ?? list.current).focus();
    focusOn.current = null;
  });
  function toggle(path, open) {
    setClosed(current => {
      const next = new Set(current);
      if (open ?? current.has(path)) next.delete(path); else next.add(path);
      return next;
    });
  }
  function finish(focus) {
    focusOn.current = focus;
    setEditing(null);
  }
  function remove(path, isFolder) {
    const rows = rowsOf(list.current);
    const at = rows.findIndex(row => row.dataset.path === path);
    const outside = row => row.dataset.path !== path && !row.dataset.path.startsWith(path + '/');
    const neighbor = rows.slice(at).find(outside) ?? rows.slice(0, at).findLast(outside);
    if (onDelete(path, isFolder)) focusOn.current = neighbor?.dataset.path ?? '';
  }
  const creator = folder => editing?.create === folder && <li><NameField key="new" label="New file name" folder={folder} extension=".tex" creates
    onSubmit={onCreate} onClose={finish} /></li>;

  // Rename and delete appear on the row under the pointer or with the focus, and always on a touch screen.
  function row({ path, name, isFolder }) {
    if (editing?.rename === path) {
      return <NameField label={'New name for ' + path} initial={name} folder={parentOf(path)} extension={isFolder ? '' : /(?<=.)\.[^.]+$/.exec(name)?.[0] ?? ''}
        onSubmit={to => onMove(path, to)} onClose={finish} />;
    }
    const open = !closed.has(path);
    const rename = () => setEditing({ rename: path });
    return <div draggable onDragStart={event => { event.stopPropagation(); startFileDrag(event, path); }}
      className={'group flex items-center rounded pr-0.5 ' + (activePath === path ? 'bg-blue-100' : 'hover:bg-slate-100')}>
      <button type="button" data-path={path} aria-label={path} title={path} aria-current={!isFolder && activePath === path ? 'page' : undefined}
        aria-expanded={isFolder ? open : undefined}
        onClick={event => {
          event.currentTarget.focus(); // Safari does not focus a button on a click, and F2 and Delete need it.
          if (isFolder) toggle(path); else selectFile(path);
        }}
        onDoubleClick={isFolder ? undefined : rename}
        onKeyDown={event => {
          if (event.key === 'F2') { event.preventDefault(); rename(); }
          if (event.key === 'Delete') { event.preventDefault(); remove(path, isFolder); }
        }}
        className="flex min-w-0 flex-1 items-center gap-1.5 rounded px-1.5 py-1 text-left focus-visible:outline focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-blue-600">
        {isFolder ? <><ChevronRight size={13} aria-hidden="true" className={'-ml-0.5 -mr-1 shrink-0 text-slate-500 ' + (open ? 'rotate-90' : '')} />
          <Folder size={14} aria-hidden="true" className="shrink-0 text-slate-500" /></> : <FileIcon name={name} />}
        <span className={'truncate ' + (isFolder ? 'font-medium' : '')}>{name}</span>
        {path === rootPath && <span title="Preview PDF builds this file" className="ml-auto shrink-0 rounded bg-slate-200 px-1 text-[10px] font-medium text-slate-700 group-hover:hidden">root</span>}
      </button>
      <span className="hidden shrink-0 group-focus-within:flex group-hover:flex [@media(hover:none)]:flex">
        {isFolder && <button type="button" className={action} aria-label={'New file in ' + path} title={'New file in ' + name}
          onClick={() => { toggle(path, true); setEditing({ create: path }); }}><FilePlus size={14} aria-hidden="true" /></button>}
        <button type="button" className={action} aria-label={'Rename ' + path} title="Rename (F2)" onClick={rename}><PencilLine size={14} aria-hidden="true" /></button>
        <button type="button" className={action} aria-label={'Delete ' + path} title="Delete" onClick={() => remove(path, isFolder)}><Trash2 size={14} aria-hidden="true" /></button>
      </span>
    </div>;
  }
  const branch = node => <ul className="space-y-0.5 text-sm">
    {creator(node.path)}
    {[...node.folders].map(([name, child]) => <li key={name + '/'} data-folder={child.path}
      className={dropFolder === child.path ? 'rounded bg-blue-50 outline outline-2 outline-blue-500' : undefined}>
      {row({ path: child.path, name, isFolder: true })}
      {!closed.has(child.path) && <div className="ml-3 border-l pl-1.5">{branch(child)}</div>}
    </li>)}
    {node.files.map(file => <li key={file.name}>{row(file)}</li>)}
  </ul>;
  return <nav ref={list} tabIndex={-1} aria-label="Project files">{branch(tree)}</nav>;
}
