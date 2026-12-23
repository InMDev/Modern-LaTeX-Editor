import React, { useState } from 'react';
import { Share2 } from 'lucide-react';
import { useModalDialog } from '../compiler/useModalDialog';
import { headerIcon } from '../Toolbar/WorkspaceHeader';

function ShareDialog({ getProject, onClose }) {
  const ref = useModalDialog();
  const [service, setService] = useState(import.meta.env.VITE_SHARE_SERVICE_URL || '');
  const [link, setLink] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  async function publish(kind) {
    setBusy(true); setError(''); setLink('');
    try {
      const { serviceURL, encodeProject, requestShare, shareLocation } = await import('./sharedProject');
      const host = serviceURL(service);
      const response = await requestShare(host + '/' + kind, { method: 'POST',
        headers: { 'Content-Type': 'application/octet-stream' }, body: encodeProject(await getProject()) });
      setLink(shareLocation(location.href, host, kind, (await response.json()).id));
    } catch (error) { setError(error.message); }
    finally { setBusy(false); }
  }
  return <dialog ref={ref} aria-labelledby="share-heading" onCancel={onClose} className="w-full max-w-md rounded-lg border p-5 shadow-xl backdrop:bg-slate-900/40">
    <h2 id="share-heading" className="mb-3 text-lg font-semibold">Share project</h2>
    <p className="mb-3 text-sm">Creating a link sends the source and included files to this service. Anyone with the link can read a snapshot or edit a live room.</p>
    <label className="block text-sm font-medium">Sharing service URL<input type="url" value={service} autoFocus disabled={busy}
      onChange={event => { setService(event.target.value); setLink(''); setError(''); }} placeholder="https://share.example.org"
      className="mt-1 w-full rounded border px-2 py-1.5" /></label>
    <div className="my-4 flex flex-wrap gap-2">
      <button className="rounded bg-blue-700 px-3 py-2 text-sm text-white disabled:opacity-50" disabled={busy || !service} onClick={() => publish('snapshots')}>Create snapshot</button>
      <button className="rounded border px-3 py-2 text-sm disabled:opacity-50" disabled={busy || !service} onClick={() => publish('rooms')}>Create live room</button>
    </div>
    {busy && <p role="status">Creating link…</p>}
    {error && <p role="alert" className="text-sm text-red-800">{error}</p>}
    {link && <><label className="block text-sm font-medium">Share link<input readOnly value={link} onFocus={event => event.target.select()}
      className="my-1 w-full rounded border p-2 font-mono text-xs" /></label>
      <a className="text-sm text-blue-700 underline" href={link} target="_blank" rel="noopener noreferrer">Open shared project</a></>}
    <div className="mt-4"><button className="rounded border px-3 py-1.5 text-sm" onClick={onClose}>Close</button></div>
  </dialog>;
}
export default function ShareButton({ getProject, label = 'Share project', disabled }) {
  const [open, setOpen] = useState(false);
  return <>
    <button type="button" title={label} aria-label={label} disabled={disabled} onClick={() => setOpen(true)} className={headerIcon}>
      <Share2 size={18} aria-hidden="true" />
    </button>
    {open && <ShareDialog getProject={getProject} onClose={() => setOpen(false)} />}
  </>;
}
