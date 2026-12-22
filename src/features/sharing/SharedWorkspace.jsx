import React, { useEffect, useLayoutEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react';
import * as Y from 'yjs';
import { compileLatexInBrowser } from '../../lib/browserCompiler';
import { projectZip } from '../projects/projectZip';
import { editSharedText, LOCAL_EDIT, parseShare, sourceOffset, textareaValue } from './sharedProject';
import { useSharedProject } from './useSharedProject';

const button = 'rounded border border-slate-300 bg-white px-3 py-1.5 text-sm font-medium hover:bg-slate-50 disabled:opacity-50';

function SharedSource({ text, source, live }) {
  const ref = useRef(null);
  const selection = useRef(null);
  const undo = useRef(null);
  useEffect(() => {
    if (!live) return;
    const manager = new Y.UndoManager(text, { trackedOrigins: new Set([LOCAL_EDIT]) });
    undo.current = manager;
    const editor = ref.current;
    function saveCaret(transaction) {
      if (document.activeElement !== editor || transaction.origin === LOCAL_EDIT) return;
      const raw = text.toString();
      selection.current = [editor.selectionStart, editor.selectionEnd].map(offset =>
        Y.createRelativePositionFromTypeIndex(text, sourceOffset(raw, offset), -1));
    }
    function historyInput(event) {
      if (!['historyUndo', 'historyRedo'].includes(event.inputType)) return;
      event.preventDefault();
      if (event.inputType === 'historyUndo') manager.undo(); else manager.redo();
    }
    text.doc.on('beforeTransaction', saveCaret);
    editor.addEventListener('beforeinput', historyInput);
    return () => {
      text.doc.off('beforeTransaction', saveCaret);
      editor.removeEventListener('beforeinput', historyInput);
      manager.destroy();
    };
  }, [live, text]);
  useLayoutEffect(() => {
    if (selection.current && document.activeElement === ref.current) {
      const offsets = selection.current.map(relative => Y.createAbsolutePositionFromRelativePosition(relative, text.doc)?.index);
      if (offsets.every(offset => offset != null)) ref.current.setSelectionRange(...offsets.map(i => textareaValue(source.slice(0, i)).length));
    }
    selection.current = null;
  }, [source, text]);
  return <textarea aria-label="Shared source" ref={ref} value={textareaValue(source)} readOnly={!live} spellCheck={false}
    onChange={event => editSharedText(text, event.target.value)}
    onKeyDown={event => {
      if (!live || event.altKey || !(event.metaKey || event.ctrlKey)) return;
      const key = event.key.toLowerCase();
      if (key !== 'z' && key !== 'y') return;
      event.preventDefault();
      if (key === 'y' || event.shiftKey) undo.current?.redo(); else undo.current?.undo();
    }}
    className="min-h-72 w-full flex-1 resize-none bg-slate-900 p-4 font-mono text-sm leading-6 text-slate-100 focus:outline-blue-400" />;
}

function Workspace({ share }) {
  const { project, doc, status } = useSharedProject(share);
  const [path, setPath] = useState(null);
  const [building, setBuilding] = useState(false);
  const [result, setResult] = useState(null);
  const [error, setError] = useState(null);
  const current = useRef(project);
  current.current = project;
  useEffect(() => () => { current.current = null; }, []);
  useEffect(() => () => { if (result?.url) URL.revokeObjectURL(result.url); }, [result]);
  const file = project?.files.find(item => item.path === (path || project.activePath));
  const view = result?.project === project ? result : null;
  async function preview() {
    setBuilding(true); setResult(null); setError(null);
    try {
      const { pdf } = await compileLatexInBrowser(project, { shouldRun: () => current.current === project });
      if (current.current === project) setResult({ project, url: URL.createObjectURL(pdf) });
    } catch (error) { if (current.current === project) setError({ project, message: error.message }); }
    finally { setBuilding(false); }
  }
  function download() {
    try {
      const link = document.createElement('a');
      const url = URL.createObjectURL(projectZip(project));
      link.href = url; link.download = project.name + '.zip'; link.click();
      setTimeout(() => URL.revokeObjectURL(url), 1000);
    } catch (error) { setError({ project, message: error.message }); }
  }
  return <main className="flex min-h-screen flex-col bg-slate-50 text-slate-800 md:h-screen">
    <header className="flex flex-wrap items-center justify-between gap-4 border-b bg-white px-4 py-3">
      <div><h1 className="text-lg font-semibold">{project?.name || 'Shared project'}</h1>
        <p role="status" className="text-sm text-slate-600">{status}</p></div>
      <div className="flex flex-wrap gap-2">{project && <>
        <button className={button} onClick={preview} disabled={!project.rootPath || building}>{building ? 'Compiling…' : 'Preview PDF'}</button>
        <button className={button} onClick={download}>Download project</button></>}
        <a className={button} href={location.pathname}>My editor</a></div>
    </header>
    {error && error.project === project && <p role="alert" className="p-3 text-red-800">{error.message}</p>}
    {project && <div className="flex min-h-0 flex-1 flex-col md:flex-row">
      <section className="flex min-h-0 min-w-0 flex-1 flex-col">
        <label className="flex items-center gap-3 p-3 text-sm font-medium">Project file
          <select value={file?.path || ''} className="max-w-full rounded border p-1" onChange={event => setPath(event.target.value)}>
            {project.files.map(item => <option key={item.path}>{item.path}</option>)}
          </select></label>
        {file && (typeof file.content === 'string' ? <SharedSource key={file.path} text={doc.getMap('files').get(file.path)}
          source={file.content} live={share.live} /> : <p className="p-4">{file.path} · {file.content.length} bytes</p>)}
      </section>
      {view && <iframe src={view.url} title="Shared project PDF" className="min-h-80 min-w-0 flex-1 border-l" />}
    </div>}
  </main>;
}

function ShareConsent({ address }) {
  const parsed = useMemo(() => {
    try { return { share: parseShare(address) }; }
    catch { return { error: 'This share link is incomplete or invalid.' }; }
  }, [address]);
  const [joined, setJoined] = useState(false);
  if (joined) return <Workspace share={parsed.share} />;
  return <main className="mx-auto mt-16 max-w-lg space-y-4 rounded-lg border bg-white p-6 text-slate-800">
    <h1 className="text-xl font-semibold">{parsed.share?.live ? 'Shared live room' : 'Shared project'}</h1>
    {parsed.error ? <p role="alert">{parsed.error}</p> : <>
      <p className="break-words text-sm">This project is hosted at <strong>{parsed.share.service}</strong>.
        {parsed.share.live ? ' Edits in this room are shared with everyone who has its link.' : ' Open a read-only copy to review or download.'}</p>
      <button className={button} onClick={() => setJoined(true)}>{parsed.share.live ? 'Join live room' : 'Open snapshot'}</button>
    </>}
    <a className="block text-sm text-blue-700 underline" href={location.pathname}>Back to my editor</a>
  </main>;
}

function subscribeAddress(update) {
  window.addEventListener('hashchange', update);
  window.addEventListener('popstate', update);
  return () => {
    window.removeEventListener('hashchange', update);
    window.removeEventListener('popstate', update);
  };
}

export default function SharedWorkspace() {
  const address = useSyncExternalStore(subscribeAddress, () => location.href);
  return <ShareConsent key={address} address={address} />;
}
