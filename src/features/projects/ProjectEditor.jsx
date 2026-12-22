import React, { useEffect, useMemo, useRef, useState } from 'react';
import { FolderOpen } from 'lucide-react';
import LatexSourceEditor from '../source/LatexSourceEditor';
import { compileLatexInBrowser } from '../../lib/browserCompiler';
import { addFiles, deleteFile, importFolder, isTexFile, moveFile, readProjectFile, searchProject } from './project';
import { projectZip } from './projectZip';
import { useProject } from './useProject';
import ProjectTree from './ProjectTree';
import BibliographyControls from '../bibliography/BibliographyControls';
import ShareButton from '../sharing/ShareButton';

const button = 'rounded border border-slate-300 bg-white px-2.5 py-1.5 text-sm font-medium text-slate-700 hover:bg-slate-50 disabled:opacity-50';
const field = 'w-full rounded border border-slate-300 bg-white px-2 py-1.5 text-sm';
const sameBuild = (a, b) => a?.rootPath === b?.rootPath && a?.files === b?.files;

function Asset({ file }) {
  const [url, setUrl] = useState('');
  const type = /\.(png|jpe?g|gif|bmp|webp)$/i.exec(file.path)?.[1].toLowerCase();
  useEffect(() => {
    if (!type) return;
    const url = URL.createObjectURL(new Blob([file.content], { type: 'image/' + (type === 'jpg' ? 'jpeg' : type) }));
    setUrl(url);
    return () => URL.revokeObjectURL(url);
  }, [file, type]);
  return <div className="overflow-auto p-4"><p>{file.path} · {file.content.byteLength} bytes</p>
    {type && url && <img className="mt-4 max-w-full" src={url} alt={file.path} />}</div>;
}

export default function ProjectEditor() {
  const { project, applyProject, latest, saving, problem, markExported } = useProject();
  const folderRef = useRef(null);
  const uploadRef = useRef(null);
  const sourceRef = useRef(null);
  const [query, setQuery] = useState('');
  const [operation, setOperation] = useState(null);
  const [path, setPath] = useState('');
  const [selectionRequest, setSelectionRequest] = useState(null);
  const [message, setMessage] = useState('');
  const [compiling, setCompiling] = useState(false);
  const [progress, setProgress] = useState('');
  const [result, setResult] = useState(null);
  const active = project?.files.find(file => file.path === project.activePath);
  const matches = useMemo(() => searchProject(project?.files || [], query), [project?.files, query]);
  const preview = result && sameBuild(result.snapshot, project) ? result : null;
  useEffect(() => () => { if (result?.url) URL.revokeObjectURL(result.url); }, [result]);

  async function run(action) {
    setMessage('');
    try { await action(); } catch (error) { setMessage(error.message); }
  }
  function selectFile(path, range = null) {
    setSelectionRequest(range);
    setOperation(null);
    void run(() => applyProject(current => current.activePath === path ? current : { ...current, activePath: path }));
  }
  function startOperation(type) {
    setOperation({ type, from: project.activePath });
    setPath(type === 'add' ? '' : project.activePath);
  }
  function submitPath(event) {
    event.preventDefault();
    void run(async () => {
      await applyProject(current => operation.type === 'add' ? addFiles(current, [{ path, content: '' }]) :
        moveFile(current, operation.from, path));
      setOperation(null);
    });
  }
  async function compile() {
    const snapshot = latest.current;
    setCompiling(true);
    setProgress('Loading compiler…');
    try {
      const { pdf, log } = await compileLatexInBrowser(snapshot, {
        shouldRun: () => sameBuild(snapshot, latest.current),
        onProgress: p => setProgress(p.phase === 'compiling' ? 'Compiling…' :
          p.phase === 'download' ? 'Downloading compiler… ' + (p.percent ?? 0) + '%' : 'Loading compiler…'),
      });
      if (sameBuild(snapshot, latest.current)) setResult({ snapshot, url: URL.createObjectURL(pdf), log });
    } catch (error) {
      if (sameBuild(snapshot, latest.current)) setResult({ snapshot, error: error.message, log: error.log });
    } finally { setCompiling(false); }
  }
  if (!project) return <p role="status" className="p-4">Opening project…</p>;
  return <main className="flex min-h-screen flex-col bg-slate-50 font-sans text-slate-800 md:h-screen">
    <header className="flex flex-wrap items-center justify-between gap-3 border-b bg-white px-4 py-3">
      <div className="flex min-w-0 items-center gap-2"><FolderOpen className="shrink-0 text-blue-600" />
        <div className="min-w-0"><h1 className="break-all text-lg font-semibold">{project.name}</h1>
          <p role={problem ? 'alert' : 'status'} className="text-xs text-slate-600">{problem ||
            (saving ? 'Saving project…' : 'Project workspace · Saved on this browser')}</p></div>
      </div>
      <div className="flex flex-wrap items-center gap-2">
        <button className={button} onClick={() => folderRef.current.click()}>Open folder</button>
        <ShareButton getProject={() => latest.current} disabled={!project.files.length} />
        <button className={button} disabled={!project.files.length} onClick={() => run(() => {
          const url = URL.createObjectURL(projectZip(project));
          const link = document.createElement('a');
          link.href = url; link.download = project.name + '.zip'; link.click();
          markExported(project);
          setTimeout(() => URL.revokeObjectURL(url), 1000);
        })}>Export project</button>
        <BibliographyControls project={project} applyProject={applyProject} sourceRef={sourceRef} onSelectRange={setSelectionRequest} />
        <button className={button} disabled={!project.rootPath || compiling} onClick={compile}>Preview PDF</button>
        {preview?.url && <a className={button} href={preview.url} download={project.rootPath.split('/').pop().replace(/\.tex$/i, '.pdf')}>Download PDF</a>}
        <a className="px-2 text-sm text-blue-700 underline" href={location.pathname}>Single document</a>
      </div>
      <input type="file" ref={folderRef} aria-label="Import project folder" hidden webkitdirectory="" multiple
        onChange={event => {
          const selection = Array.from(event.target.files);
          event.target.value = '';
          if (!selection.length) return;
          void run(async () => {
            const next = await importFolder(selection);
            if (latest.current.files.length && !confirm('Replace this project with the selected folder? Export your current project to keep a separate copy.')) return;
            await applyProject(() => next);
            setQuery(''); setOperation(null); setSelectionRequest(null);
          });
        }} />
    </header>
    {message && <p role="alert" className="bg-amber-50 px-4 py-2 text-sm">{message}</p>}
    <div className="flex min-h-0 flex-1 flex-col md:flex-row">
      <aside aria-label="Project sidebar" className="max-h-[45vh] space-y-4 overflow-auto border-r bg-white p-3 md:max-h-none md:w-64 md:shrink-0">
        <label className="block text-sm font-medium">Root TeX file
          <select className={field} value={project.rootPath ?? ''} disabled={!project.rootPath}
            onChange={event => { const rootPath = event.target.value; void run(() => applyProject(current => ({ ...current, rootPath }))); }}>
            {!project.rootPath && <option value="">Choose a .tex file</option>}
            {project.files.filter(isTexFile).map(file => <option key={file.path}>{file.path}</option>)}
          </select>
        </label>
        <label className="block text-sm font-medium">Search project<input className={field} type="search" value={query}
          onChange={event => setQuery(event.target.value)} /></label>
        {query ? <section aria-label="Project search results"><p className="pb-1 text-xs text-slate-600">{matches.length === 200 ? 'First 200 matching lines' : matches.length + ' matching lines'}</p>
          {matches.map(match => <button key={match.path + ':' + match.line} className="block w-full rounded p-1 text-left hover:bg-blue-50"
            onClick={() => selectFile(match.path, match)}><strong className="block break-all text-xs">{match.path}:{match.line}</strong>
            <span className="block truncate text-sm">{match.text}</span></button>)}</section> :
          <ProjectTree files={project.files} activePath={project.activePath} selectFile={selectFile} />}
        <div className="flex flex-wrap gap-1">
          <button className={button} onClick={() => startOperation('add')}>Add file</button>
          <button className={button} onClick={() => uploadRef.current.click()}>Import files</button>
          <button className={button} disabled={!active} onClick={() => startOperation('move')}>Rename or move</button>
          <button className={button} disabled={!active} onClick={() => {
            if (confirm('Delete ' + active.path + ' from the project?')) void run(() => applyProject(current => deleteFile(current, active.path)));
          }}>Delete file</button>
          <input type="file" ref={uploadRef} aria-label="Import project files" hidden multiple onChange={event => {
            const chosen = Array.from(event.target.files);
            event.target.value = '';
            void run(async () => {
              const files = await Promise.all(chosen.map(file => readProjectFile(file)));
              await applyProject(current => addFiles(current, files));
            });
          }} />
        </div>
        {operation && <form className="space-y-2" onSubmit={submitPath}>
          <label className="block text-sm">File path<input className={field} autoFocus required value={path}
            onChange={event => setPath(event.target.value)} placeholder="chapters/intro.tex" /></label>
          <button className={button}>{operation.type === 'add' ? 'Create file' : 'Apply path'}</button>{' '}
          <button className={button} type="button" onClick={() => setOperation(null)}>Cancel</button>
        </form>}
      </aside>
      <section aria-label="Project editor" className="source-pane flex min-h-96 min-w-0 flex-1 flex-col md:min-h-0">
        {active ? <>
          <h2 className="break-all bg-slate-800 px-4 py-2 font-mono text-xs text-slate-100">{active.path}</h2>
          {typeof active.content === 'string' ?
            <LatexSourceEditor key={active.path} inputRef={sourceRef} value={active.content}
              selectionRequest={selectionRequest} onNavigated={() => setSelectionRequest(null)} navigate={setSelectionRequest}
              onChange={content => run(() => applyProject(current => ({ ...current, files: current.files.map(file =>
                file.path === active.path ? { ...file, content } : file) })))} /> : <Asset key={active.path} file={active} />}
        </> : <p className="p-5">Open a folder or add a file to start a project.</p>}
      </section>
      {(compiling || preview) && <section aria-label="Project PDF preview" className="flex min-h-64 min-w-0 flex-1 flex-col border-l md:min-h-0">
        <div className="flex items-center justify-between bg-slate-100 px-3 py-2 text-sm">
          <span role="status">{compiling ? progress : project.rootPath}</span>
          {!compiling && <button className={button} onClick={() => setResult(null)}>Close preview</button>}
        </div>
        {preview?.error && <p role="alert" className="p-2 text-red-800">{preview.error}</p>}
        {preview?.log && <details open={Boolean(preview.error)} className="px-3 py-2 text-xs"><summary className="cursor-pointer">Compiler log</summary>
          <pre className="max-h-72 overflow-auto whitespace-pre-wrap">{preview.log}</pre></details>}
        {preview?.url && <iframe title="Project PDF" className="min-h-64 w-full flex-1" src={preview.url} />}
      </section>}
    </div>
  </main>;
}
