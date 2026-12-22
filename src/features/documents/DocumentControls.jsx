import React, { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { Pencil, X } from 'lucide-react';
import { documentName, DRAFT_VERSION, VERSION_LIMIT } from './workspace';
import { compareSource } from './documentDiff';

const button = 'rounded-md border border-slate-300 bg-white px-3 py-1.5 text-sm font-medium hover:bg-slate-50 disabled:opacity-50';
const primary = 'rounded-md bg-blue-700 px-3 py-1.5 text-sm font-medium text-white hover:bg-blue-800 disabled:opacity-50';

export function DocumentTitle({ disabled, name, renaming, setRenaming, onRename }) {
  const [draft, setDraft] = useState(name);
  const [invalid, setInvalid] = useState(false);
  const field = useRef(null);
  const trigger = useRef(null);
  const restoreFocus = useRef(false);
  useLayoutEffect(() => {
    if (renaming) {
      setDraft(name);
      setInvalid(false);
      field.current?.focus();
      field.current?.select();
    } else if (restoreFocus.current) { trigger.current?.focus(); restoreFocus.current = false; }
  }, [renaming, name]);

  if (!renaming) return (
    <h1 className="min-w-0 text-[15px] font-semibold leading-tight">
      <button ref={trigger} type="button" aria-label="Rename document" disabled={disabled} title={name} onClick={() => setRenaming(true)}
        className="flex max-w-full items-center gap-1.5 rounded px-1 text-left hover:bg-slate-100">
        <span className="truncate">{name}</span><Pencil size={13} aria-hidden="true" className="shrink-0 text-slate-500" />
      </button>
    </h1>
  );
  const commit = (showError) => {
    const next = documentName(draft);
    if (!next && showError) { setInvalid(true); return; }
    if (next && next !== name) onRename(next);
    setRenaming(false);
  };
  return (
    <div className="min-w-0">
      <input ref={field} aria-label="Document name" aria-invalid={invalid || undefined}
        aria-describedby={invalid ? 'document-name-error' : undefined} value={draft}
        onChange={(event) => { setDraft(event.target.value); setInvalid(false); }}
        onBlur={() => commit(false)}
        onKeyDown={(event) => {
          event.stopPropagation();
          if (event.nativeEvent.isComposing || event.keyCode === 229) return;
          if (event.key === 'Enter') { event.preventDefault(); restoreFocus.current = Boolean(documentName(draft)); commit(true); }
          if (event.key === 'Escape') { event.preventDefault(); restoreFocus.current = true; setRenaming(false); }
        }}
        className="w-full min-w-0 rounded border border-slate-400 px-1 py-0.5 text-sm font-semibold" />
      {invalid && <p id="document-name-error" role="alert" className="max-w-64 text-xs text-red-700">Use a short, valid filename without slashes or reserved characters.</p>}
    </div>
  );
}

function Modal({ title, onClose, children, wide = false }) {
  const ref = useRef(null);
  useEffect(() => {
    const el = ref.current;
    const previousFocus = document.activeElement;
    el.showModal();
    return () => {
      el.close();
      if (previousFocus instanceof HTMLElement && previousFocus.isConnected) previousFocus.focus();
    };
  }, []);
  return (
    <dialog ref={ref} aria-label={title} onCancel={(event) => { event.preventDefault(); onClose?.(); }}
      className={`m-auto ${wide ? 'w-[min(96vw,72rem)]' : 'w-[min(92vw,36rem)]'} max-h-[85dvh] overflow-y-auto rounded-xl border border-slate-200 bg-white p-5 text-slate-900 shadow-xl backdrop:bg-slate-950/40`}>
      <header className="mb-3 flex items-center justify-between gap-3">
        <h2 className="text-lg font-semibold">{title}</h2>
        {title === 'Version history' && <button type="button" aria-label="Close version history" disabled={!onClose} onClick={onClose} className="inline-flex h-9 w-9 items-center justify-center rounded hover:bg-slate-100 disabled:opacity-50"><X size={18} /></button>}
      </header>
      {children}
    </dialog>
  );
}

export function RecoveryDialog({ draft, busy, problem, onRestore, onDecline, onDownload }) {
  return (
    <Modal title="Recover document">
      <p className="text-sm text-slate-700">This browser has an autosaved copy of <strong className="break-all">{draft.doc.name}</strong> from {new Date(draft.at).toLocaleString()}.</p>
      <p className="mt-1 text-sm text-slate-700">{problem ? 'Download the draft to keep a copy, or continue without changing the saved draft.' : 'If you keep the current document, the autosaved copy moves to Version history.'}</p>
      {problem && <p role="alert" className="mt-2 text-sm text-red-700">{problem}</p>}
      <div className="mt-4 flex flex-wrap gap-2">
        <button type="button" className={primary} disabled={busy || Boolean(problem)} onClick={onRestore}>Restore draft</button>
        <button type="button" className={button} disabled={busy} onClick={onDecline}>Keep current document</button>
        <button type="button" className={button} onClick={onDownload}>Download draft</button>
      </div>
    </Modal>
  );
}

function SourceDiff({ saved, current }) {
  const diff = useMemo(() => compareSource(saved.source, current.source), [saved.source, current.source]);
  const added = diff.rows.filter((row) => row.kind === 'add').length;
  const removed = diff.rows.filter((row) => row.kind === 'remove').length;
  return (
    <section aria-label="Source diff" className="min-w-0">
      <div className="mb-2 flex flex-wrap items-center justify-between gap-2 text-xs text-slate-600">
        <span>Saved version → Current document</span>
        {diff.status === 'changed' && <span><strong className="text-emerald-800">{added} {added === 1 ? 'addition' : 'additions'}</strong>{' · '}<strong className="text-rose-800">{removed} {removed === 1 ? 'deletion' : 'deletions'}</strong></span>}
      </div>
      {saved.name !== current.name && <p className="mb-2 break-all text-xs text-slate-600">Name: {saved.name} → {current.name}</p>}
      {diff.status === 'identical' && <p className="rounded border border-slate-200 bg-slate-50 p-4 text-sm text-slate-600">No source changes.</p>}
      {diff.status === 'too-large' && <p className="rounded border border-amber-200 bg-amber-50 p-4 text-sm text-amber-900">Diff is too large to display. The full saved source is still available in Preview source.</p>}
      {diff.status === 'changed' && (
        <div role="region" aria-label="Scrollable source diff" tabIndex={0} className="max-h-[45vh] overflow-auto rounded border border-slate-200 bg-white font-mono text-xs leading-5 focus-visible:outline focus-visible:outline-2 focus-visible:outline-blue-600">
          <table className="w-full min-w-max border-collapse text-left"><tbody>
            {diff.rows.map((row, index) => {
              const ending = row.text.endsWith('\r\n') ? 'CRLF' : row.text.endsWith('\r') ? 'CR' : row.text.endsWith('\n') ? (row.kind === 'context' ? '' : 'LF') : 'No newline at end of file';
              const text = row.text.replace(/(?:\r\n|\r|\n)$/, '');
              return <tr key={index} className={row.kind === 'add' ? 'bg-emerald-50 text-emerald-950' : row.kind === 'remove' ? 'bg-rose-50 text-rose-950' : 'text-slate-700'}>
                <td aria-label={`Saved line ${row.oldLine ?? 'none'}`} className="w-12 select-none px-2 text-right text-slate-500">{row.oldLine}</td>
                <td aria-label={`Current line ${row.newLine ?? 'none'}`} className="w-12 select-none px-2 text-right text-slate-500">{row.newLine}</td>
                <td className="w-8 select-none px-2 font-bold"><span className="sr-only">{row.kind === 'add' ? 'Added' : row.kind === 'remove' ? 'Removed' : 'Unchanged'}</span><span aria-hidden="true">{row.kind === 'add' ? '+' : row.kind === 'remove' ? '−' : ' '}</span></td>
                <td className="w-full whitespace-pre px-2"><span>{text}</span>{ending && <span className="ml-2 font-sans text-[10px] text-slate-600">{ending}</span>}</td>
              </tr>;
            })}
          </tbody></table>
        </div>
      )}
    </section>
  );
}

export function HistoryDialog({ draft, versions, current, busy, problem, onClose, onSave, onRestore }) {
  const entries = useMemo(() => [...(draft ? [{ ...draft, id: DRAFT_VERSION, kind: 'latest' }] : []), ...versions], [draft, versions]);
  const [selectedId, setSelectedId] = useState(() => entries[0]?.id);
  const [message, setMessage] = useState('');
  const selected = entries.find((entry) => entry.id === selectedId) || entries[0];
  return (
    <Modal title="Version history" onClose={busy ? undefined : onClose} wide>
      <div className="mb-4 flex flex-wrap items-center justify-between gap-3">
        <p className="text-sm text-slate-600">Saved in this browser · Up to {VERSION_LIMIT} previous versions</p>
        <button type="button" className={button} disabled={busy || Boolean(problem)} onClick={async () => { setMessage(''); if (await onSave()) setMessage('Version saved.'); }}>Save version</button>
      </div>
      <p role="status" className={message ? 'mb-3 text-sm text-slate-600' : 'sr-only'}>{message}</p>
      {problem && <p role="alert" className="mb-3 text-sm text-red-700">{problem}</p>}
      {entries.length === 0 ? <p className="py-4 text-sm text-slate-500">No saved versions yet.</p> : (
        <div className="grid gap-4 md:grid-cols-[minmax(12rem,15rem)_minmax(0,1fr)]">
          <div role="group" aria-label="Saved versions" className="max-h-48 space-y-1 overflow-y-auto md:max-h-[55vh]">
            {entries.map((entry) => {
              const label = entry.kind === 'latest' ? 'Latest autosave' : entry.kind === 'autosave' ? 'Autosave checkpoint' : 'Saved version';
              return <button key={entry.id} type="button" aria-pressed={selected?.id === entry.id} onClick={() => setSelectedId(entry.id)}
                className={`block w-full rounded-md border px-3 py-2 text-left focus-visible:outline focus-visible:outline-2 focus-visible:outline-blue-600 ${selected?.id === entry.id ? 'border-blue-400 bg-blue-50' : 'border-transparent hover:bg-slate-50'}`}>
                <span className="block text-sm font-medium text-slate-900">{label}</span>
                <span className="block break-all text-xs text-slate-600">{entry.doc.name}</span>
                <time className="block text-xs text-slate-500" dateTime={new Date(entry.at).toISOString()}>{new Date(entry.at).toLocaleString()}</time>
              </button>;
            })}
          </div>
          <div className="min-w-0">
            <SourceDiff saved={selected.doc} current={current} />
            <details className="mt-3 text-xs text-slate-700">
              <summary className="cursor-pointer font-medium">Preview source</summary>
              <pre tabIndex={0} className="mt-2 max-h-48 overflow-auto whitespace-pre-wrap break-words rounded bg-slate-100 p-2 focus-visible:outline focus-visible:outline-2 focus-visible:outline-blue-600">{selected.doc.source}</pre>
            </details>
            <div className="mt-4 flex flex-wrap items-center justify-between gap-3 border-t border-slate-200 pt-3">
              <span className="text-xs text-slate-600">Restoring keeps your current document in history.</span>
              <button type="button" className={primary} disabled={busy || Boolean(problem)} onClick={() => onRestore(selected)}>Restore version</button>
            </div>
          </div>
        </div>
      )}
    </Modal>
  );
}
