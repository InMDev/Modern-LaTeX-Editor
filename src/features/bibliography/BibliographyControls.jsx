import React, { useMemo, useRef, useState } from 'react';
import { useModalDialog } from '../compiler/useModalDialog';
import { sourceOffsets } from '../source/sourceOffsets';
import { defaultBibPath, importDatabase, insertCitation, readLibrary, saveEntry } from './library';

const button = 'rounded border border-slate-300 bg-white px-2.5 py-1.5 text-sm hover:bg-slate-100 disabled:opacity-50';
const primary = 'rounded bg-blue-700 px-3 py-1.5 text-sm text-white hover:bg-blue-800 disabled:opacity-50';
const input = 'block w-full rounded border border-slate-300 px-2 py-1.5 text-sm';
const pageSize = 50;

function bibliographySelection(project, field) {
  const active = project.files.find(file => file.path === project.activePath);
  if (!field || !active || typeof active.content !== 'string' || !/\.tex$/i.test(active.path)) return null;
  const offsets = sourceOffsets(active.content);
  return { path: active.path, source: active.content, start: offsets.toSource(field.selectionStart), end: offsets.toSource(field.selectionEnd) };
}

function LibraryDialog({ project, applyProject, initialSelection, onSelectRange, onClose }) {
  const dialog = useModalDialog();
  const fileInput = useRef(null);
  const [selection, setSelection] = useState(initialSelection);
  const [target, setTarget] = useState(() => defaultBibPath(project));
  const [editing, setEditing] = useState(null);
  const [deleting, setDeleting] = useState(null);
  const [query, setQuery] = useState('');
  const [limit, setLimit] = useState(pageSize);
  const [error, setError] = useState('');
  const [status, setStatus] = useState('');
  const [busy, setBusy] = useState(false);
  const { library, problem } = useMemo(() => {
    try { return { library: readLibrary(project) }; }
    catch (e) { return { problem: e.message }; }
  }, [project]);
  const bibFiles = project.files.filter(file => /\.bib$/i.test(file.path));
  const database = bibFiles.find(file => file.path === target);
  const rows = useMemo(() => {
    if (!library) return [];
    const needle = query.trim().toLowerCase();
    return [...library.missing.map(key => ({ key })), ...library.entries.values()]
      .filter(row => !needle || [row.key, row.fields?.get('title')?.text, row.fields?.get('author')?.text]
        .some(text => text?.toLowerCase().includes(needle)));
  }, [library, query]);

  function edit(key = '', before = null) {
    setError('');
    setStatus('');
    setEditing({ before, key, type: before?.type ?? 'article', title: before?.fields.get('title')?.text ?? '',
      author: before?.fields.get('author')?.text ?? '', year: before?.fields.get('year')?.text ?? '' });
  }
  async function perform(action) {
    if (busy) return;
    setError('');
    setStatus('');
    setBusy(true);
    try { await action(); } catch (e) { setError(e.message); }
    finally { setBusy(false); }
  }
  async function change(updater, message) {
    let next;
    await applyProject(previous => { next = updater(previous); return next; });
    if (selection) {
      const source = next.files.find(file => file.path === selection.path)?.content;
      // Bibliography declarations typically land after the selection. Keep a caret that is still anchored.
      setSelection(source?.startsWith(selection.source.slice(0, selection.end)) ? { ...selection, source } : null);
    }
    setEditing(null);
    setDeleting(null);
    setStatus(message);
  }
  function exportBib() {
    const url = URL.createObjectURL(new Blob([database.content], { type: 'application/x-bibtex' }));
    const a = document.createElement('a');
    a.href = url;
    a.download = target.split('/').at(-1);
    a.click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  }
  const close = () => { if (!busy) onClose(); };
  return <dialog ref={dialog} aria-labelledby="bib-title" onCancel={event => { event.preventDefault(); close(); }}
    className="m-auto max-h-[88dvh] w-[min(94vw,42rem)] overflow-auto rounded-lg border bg-white p-5 text-slate-900 shadow-xl backdrop:bg-black/40">
    <header className="mb-4 flex items-center justify-between gap-3">
      <h2 id="bib-title" className="text-lg font-semibold">Bibliography</h2>
      <button type="button" className={button} onClick={close} disabled={busy}>Close</button>
    </header>
    {error || problem ? <p role="alert" className="mb-3 text-sm text-red-700">{error || problem}</p> : null}
    {status && <p role="status" className="mb-3 text-sm text-slate-700">{status}</p>}
    {editing ? <form onSubmit={event => { event.preventDefault(); perform(() => change(
      p => saveEntry(p, editing.before?.path || target, editing.before, editing), 'Entry saved.')); }}>
      <fieldset disabled={busy} className="grid gap-3 sm:grid-cols-2">
        <legend className="mb-2 font-medium">{editing.before ? 'Edit entry' : 'Add entry'}</legend>
        {[['key','Citation key'], ['type','Entry type'], ['title','Title'], ['author','Author'], ['year','Year']].map(([name, label]) =>
          <label key={name} className="text-sm">{label}
            <input className={input} autoFocus={name === 'key'} required={name === 'key' || name === 'type'} value={editing[name]}
              onChange={event => setEditing({ ...editing, [name]: event.target.value })} />
          </label>)}
        <div className="col-span-full flex justify-end gap-2">
          <button type="button" className={button} onClick={() => { setEditing(null); setError(''); }}>Cancel</button>
          <button className={primary}>Save entry</button>
        </div>
      </fieldset>
    </form> : deleting ? <section aria-label="Delete entry">
      <p className="mb-3">Delete <strong>{deleting.key}</strong> from {deleting.path}?
        {library?.citations.has(deleting.key) && ' Its citations will be listed as missing.'}</p>
      <div className="flex gap-2"><button className={button} onClick={() => setDeleting(null)} disabled={busy}>Cancel</button>
        <button className={primary} disabled={busy} onClick={() => perform(() => change(
          p => saveEntry(p, deleting.path, deleting, null), 'Entry deleted.'))}>Confirm deletion</button></div>
    </section> : <fieldset disabled={busy}>
      <div className="mb-3 flex flex-wrap items-end gap-2">
        <label className="grow text-sm">Bibliography file
          <select className={input} value={target} onChange={event => setTarget(event.target.value)}>
            {(bibFiles.length ? bibFiles.map(file => file.path) : [target]).map(path => <option key={path}>{path}</option>)}
          </select>
        </label>
        <button type="button" className={primary} disabled={!library} onClick={() => edit()}>Add entry</button>
        <button type="button" className={button} disabled={!library} onClick={() => fileInput.current.click()}>Import .bib</button>
        <input type="file" ref={fileInput} aria-label="Import bibliography file" accept=".bib" hidden onChange={event => {
          const file = event.target.files[0];
          event.target.value = '';
          if (file) perform(async () => {
            const text = new TextDecoder('utf-8', { fatal: true, ignoreBOM: true }).decode(await file.arrayBuffer());
            await change(p => importDatabase(p, target, text), 'Bibliography imported.');
          });
        }} />
        <button type="button" className={button} disabled={!database} onClick={exportBib}>Export .bib</button>
      </div>
      {library && <>
        <label className="block text-sm">Find citation
          <input type="search" className={input} value={query} onChange={event => { setQuery(event.target.value); setLimit(pageSize); }} />
        </label>
        {!selection && <p className="mt-2 text-sm text-slate-600">Place the caret in a TeX file to insert a citation.</p>}
        <ul className="mt-2 divide-y">
          {rows.slice(0, limit).map(row => {
            const count = library.citations.get(row.key)?.length || 0;
            return <li key={row.key} className="flex flex-wrap items-center gap-2 py-2">
              <div className="min-w-0 flex-1 break-words">
                <strong>{row.key}</strong>{row.fields?.get('title')?.text && <span> · {row.fields.get('title').text}</span>}
                <div className="text-xs text-slate-600">{row.path || 'Missing entry'} · {count} {count === 1 ? 'citation' : 'citations'}{library.allCited && row.path ? ' · included by nocite{*}' : ''}</div>
              </div>
              {row.path ? <>
                <button type="button" className={button} disabled={!selection} aria-label={'Insert citation ' + row.key} onClick={() => perform(async () => {
                  let result;
                  await applyProject(p => { result = insertCitation(p, selection, row.key); return result.project; });
                  onClose();
                  onSelectRange({ start: result.caret, end: result.caret });
                })}>Cite</button>
                <button type="button" className={button} aria-label={'Edit ' + row.key} onClick={() => edit(row.key, row)}>Edit</button>
                <button type="button" className={button} aria-label={'Delete ' + row.key} onClick={() => { setError(''); setDeleting(row); }}>Delete</button>
              </> : <button type="button" className={button} aria-label={'Add missing entry ' + row.key} onClick={() => edit(row.key)}>Add missing entry</button>}
            </li>;
          })}
        </ul>
        {!rows.length && <p className="mt-3 text-sm text-slate-600">{query ? 'No matching entries.' : 'No bibliography entries yet.'}</p>}
        {rows.length > limit && <button type="button" className={button} onClick={() => setLimit(limit + pageSize)}>Show more ({rows.length - limit})</button>}
      </>}
    </fieldset>}
  </dialog>;
}

export default function BibliographyControls({ project, applyProject, sourceRef, onSelectRange }) {
  const [open, setOpen] = useState(() => new URLSearchParams(location.search).has('bibliography'));
  const selection = useRef(null);
  return <>
    <button type="button" className={button} onMouseDown={event => event.preventDefault()} onClick={() => {
      selection.current = bibliographySelection(project, sourceRef.current);
      setOpen(true);
    }}>Bibliography</button>
    {open && <LibraryDialog project={project} applyProject={applyProject} initialSelection={selection.current}
      onSelectRange={onSelectRange} onClose={() => setOpen(false)} />}
  </>;
}
