import React, { useEffect, useMemo, useRef, useState } from 'react';
import { flushSync } from 'react-dom';
import { BookMarked, Download, FileArchive, FilePlus, FileText, FileUp, FolderOpen, PanelLeft, Play, X } from 'lucide-react';
import { Editor } from '../../App';
import { absorb, openHistory, record, renameHistories } from '../source/fileHistory';
import { DocumentTitle } from '../documents/DocumentControls';
import WorkspaceHeader, { headerIcon } from '../Toolbar/WorkspaceHeader';
import { ENABLE_SHARING } from '../../constants/flags';
import { compileLatexInBrowser } from '../../lib/browserCompiler';
import { addFiles, createProject, deleteFile, importFolder, isTexFile, moveFile, readProjectFile, searchProject } from './project';
import PlainFileEditor from './PlainFileEditor';
import { addImage, editDocumentBody, findImage, keepPackages } from './visualEdit';
import { projectZip } from './projectZip';
import { useProject } from './useProject';
import ProjectTree from './ProjectTree';
import { droppedFiles, useFileDrop } from './useFileDrop';
import BibliographyDialog from '../bibliography/BibliographyDialog';
import ShareButton from '../sharing/ShareButton';

const button = 'rounded border border-slate-300 bg-white px-2.5 py-1.5 text-sm font-medium text-slate-700 hover:bg-slate-50 disabled:opacity-50';
const field = 'w-full rounded border border-slate-300 bg-white px-2 py-1.5 text-sm placeholder:text-slate-500';
const icon = 'inline-flex h-8 w-8 items-center justify-center rounded text-slate-600 hover:bg-slate-100';

function download(blob, name) {
  const link = document.createElement('a');
  link.href = URL.createObjectURL(blob);
  link.download = name;
  link.click();
  setTimeout(() => URL.revokeObjectURL(link.href), 1000);
}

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
  const { project, untouched, applyProject, latest, saving, problem, markExported } = useProject();
  const folderRef = useRef(null);
  const uploadRef = useRef(null);
  const sourceRef = useRef(null);
  const [filesOpen, setFilesOpen] = useState(true);
  const [view, setView] = useState('both');
  const [query, setQuery] = useState('');
  const [editing, setEditing] = useState(null);
  const [renaming, setRenaming] = useState(false);
  const [bibliography, setBibliography] = useState(() => new URLSearchParams(location.search).has('bibliography'));
  const [viewSlot, setViewSlot] = useState(null);
  const [actionSlot, setActionSlot] = useState(null);
  const [selectionRequest, setSelectionRequest] = useState(null);
  const [message, setMessage] = useState('');
  const [compiling, setCompiling] = useState(null); // null | 'preview' | 'export'
  const [progress, setProgress] = useState('');
  const [result, setResult] = useState(null);
  // Undo history by file. Another project starts over, also when it has files with the same names.
  const histories = useRef({ project: 0, files: new Map() });
  function startOver() {
    histories.current = { project: histories.current.project + 1, files: new Map() };
  }
  const active = project?.files.find(file => file.path === project.activePath);
  const matches = useMemo(() => searchProject(project?.files || [], query), [project?.files, query]);
  const isText = typeof active?.content === 'string';
  const history = useMemo(() => isText ? openHistory(histories.current.files, active.path, active.content) : null,
    [histories.current, active?.path, isText]);
  const preview = result && sameBuild(result.snapshot, project) ? result : null;
  useEffect(() => () => { if (result?.url) URL.revokeObjectURL(result.url); }, [result]);

  // A message stays until the next command. Typing and opening a file leave it, also because the page moves when it goes.
  async function attempt(action) {
    try { await action(); } catch (error) { setMessage(error.message); }
  }
  function run(action) {
    setMessage('');
    return attempt(action);
  }
  function selectRange(range) {
    if (range) setView(current => current === 'visual' ? 'latex' : current);
    setSelectionRequest(range);
  }
  function selectFile(path, range = null) {
    selectRange(range);
    void attempt(() => applyProject(current => current.activePath === path ? current : { ...current, activePath: path }));
  }
  function newFile() {
    if (editing) flushSync(() => document.activeElement.blur()); // Keeps the name that is being typed.
    setQuery('');
    setFilesOpen(true);
    setEditing({ create: '' });
  }
  // The name is checked before anything changes, so the sidebar can show what is wrong with it. Returns whether the
  // caret goes to the new file.
  function createFile(path) {
    const file = { path, content: '' };
    addFiles(latest.current, [file]);
    void run(() => applyProject(current => addFiles(current, [file])));
    if (view === 'visual' && isTexFile(file)) return false;
    setSelectionRequest({ start: 0, end: 0 });
    return true;
  }
  function move(from, to) {
    moveFile(latest.current, from, to);
    void run(() => applyProject(current => {
      const next = moveFile(current, from, to);
      renameHistories(histories.current.files, new Map(next.files.map(({ path }, i) => [current.files[i].path, path])));
      return next;
    }));
  }
  function remove(path, isFolder) {
    const inside = project.files.filter(file => file.path.startsWith(path + '/')).length;
    if (!confirm('Delete ' + path + (isFolder ? ' and the ' + (inside === 1 ? 'file' : inside + ' files') + ' in it' : '') + ' from the project?')) return false;
    void run(() => applyProject(current => {
      const next = deleteFile(current, path);
      for (const file of current.files) if (!next.files.includes(file)) histories.current.files.delete(file.path);
      return next;
    }));
    return true;
  }
  // Undo in each changed file takes the change back.
  const applyStep = change => applyProject(current => {
    const next = change(current);
    for (const { path, content } of next.files) {
      const old = current.files.find(file => file.path === path)?.content;
      if (old === content) continue;
      if (typeof old !== 'string' || typeof content !== 'string') histories.current.files.delete(path);
      else {
        const h = openHistory(histories.current.files, path, old);
        absorb(h, old);
        record(h, { source: content, html: null, selection: null }, { pane: 'source' });
      }
    }
    return next;
  });
  // `folder` is the name of a folder that holds all the files.
  async function importFiles(files, folder) {
    if (!files.length) throw new Error('There are no files to import.');
    // Someone importing their own TeX files is done with the sample document.
    if (untouched?.sample && latest.current === untouched.project && files.some(isTexFile)) {
      const next = folder ? createProject(folder, files.map(file => ({ ...file, path: file.path.slice(folder.length + 1) }))) :
        createProject(project.name, files);
      return applyProject(() => { startOver(); return next; });
    }
    const paths = new Set(files.map(file => file.path));
    const taken = latest.current.files.filter(file => paths.has(file.path)).map(file => file.path);
    const unreadable = files.find(file => file.path === latest.current.rootPath && !isTexFile(file));
    if (unreadable) throw new Error(unreadable.path + ' is not UTF-8 text, so it cannot replace the root file. Save it as UTF-8 and try again.');
    if (taken.length && !confirm('The project already has ' + (taken.length > 5 ? taken.length + ' of these files' : taken.join(', ')) +
      '. Replace ' + (taken.length === 1 ? 'it' : 'them') + '?')) return;
    await applyStep(current => addFiles({ ...current, files: current.files.filter(file => !paths.has(file.path)) }, files));
  }
  const dropFolder = useFileDrop({
    onFiles: (dataTransfer, target) => {
      const dropped = droppedFiles(dataTransfer);
      setQuery('');
      setFilesOpen(true);
      void run(async () => {
        const { files, folder } = await dropped;
        await importFiles(await Promise.all(files.map(({ file, path }) => readProjectFile(file, (target && target + '/') + path))), target ? null : folder);
      });
    },
    onMove: (path, folder) => {
      const to = (folder && folder + '/') + path.split('/').pop();
      if (to !== path && to !== path + '/' + path.split('/').pop()) void run(() => move(path, to));
    },
  });
  const editFile = (path, content) => attempt(() => applyProject(current => ({ ...current, files: current.files.map(file =>
    file.path === path ? { ...file, content } : file) })));
  const editSource = content => editFile(active.path, content);
  const readFile = (current, path) => {
    const { content } = current.files.find(file => file.path === path) ?? {};
    return typeof content === 'string' ? content : '';
  };
  const projectFile = active && isTexFile(active) && {
    header: { view: viewSlot, actions: actionSlot },
    history,
    read: () => readFile(latest.current, active.path),
    root: active.path === project.rootPath ? null : {
      path: project.rootPath, content: readFile(project, project.rootPath), read: () => readFile(latest.current, latest.current.rootPath),
      write: content => editFile(project.rootPath, content),
      restore: content => editFile(project.rootPath, keepPackages(latest.current, content)),
    },
    keepPackages: source => active.path === project.rootPath ? keepPackages(latest.current, source) : source,
    editBody: body => attempt(() => applyProject(current => editDocumentBody(current, active.path, body))),
    findImage: reference => findImage(latest.current, reference),
    async addImage(file) {
      const content = new Uint8Array(await file.arrayBuffer());
      let reference;
      await run(() => applyProject(current => {
        const added = addImage(current, file.name, content);
        reference = added.reference;
        return added.project;
      }));
      return reference;
    },
  };
  async function compile(purpose, snapshot, options) {
    setCompiling(purpose);
    setProgress('Loading compiler…');
    try {
      return await compileLatexInBrowser(snapshot, {
        ...options,
        onProgress: p => setProgress(p.phase === 'compiling' ? 'Compiling…' :
          p.phase === 'download' ? 'Downloading compiler… ' + (p.percent ?? 0) + '%' : 'Loading compiler…'),
      });
    } finally { setCompiling(null); }
  }
  async function previewPdf() {
    const snapshot = latest.current;
    const current = () => sameBuild(snapshot, latest.current);
    const show = result => current() ? setResult({ snapshot, ...result }) :
      setMessage('The project changed while its preview was being made. Choose Preview PDF to see it as it is now.');
    setMessage('');
    try {
      const { pdf, log } = await compile('preview', snapshot, { shouldRun: current });
      show({ pdf, url: URL.createObjectURL(pdf), log });
    } catch (error) { show({ error: error.message, log: error.log }); }
  }
  // Exports the project as it was when the command was chosen. Work can go on in the meantime.
  async function exportPdf() {
    const snapshot = latest.current;
    const name = snapshot.rootPath.split('/').pop().replace(/\.tex$/i, '') + '.pdf';
    setMessage('');
    try {
      download(preview?.pdf ?? (await compile('export', snapshot)).pdf, name);
    } catch (error) {
      if (sameBuild(snapshot, latest.current)) setResult({ snapshot, error: error.message, log: error.log });
      else setMessage('The PDF was not exported. ' + error.message + ' Choose Preview PDF to see the compiler log.');
    }
  }
  function exportProject() {
    download(projectZip(project), project.name + '.zip');
    markExported(project);
  }
  const pdfOpen = compiling === 'preview' || Boolean(preview);
  if (!project) return <p role="status" className="p-4">Opening project…</p>;
  return <div className="flex min-h-screen flex-col bg-slate-50 font-sans text-slate-800 md:h-screen">
    <WorkspaceHeader
      start={<button type="button" className={headerIcon + ' -ml-1 sm:-ml-3'} aria-label="Project files panel" title={filesOpen ? 'Hide files' : 'Show files'}
        aria-expanded={filesOpen} onClick={() => setFilesOpen(!filesOpen)}><PanelLeft size={19} aria-hidden="true" /></button>}
      title={<>
        <DocumentTitle kind="project" name={project.name} renaming={renaming} setRenaming={setRenaming}
          onRename={name => run(() => applyProject(current => ({ ...current, name })))} />
        {active && !renaming && <h2 title={active.path} className="min-w-0 shrink-[4] truncate border-l border-slate-300 pl-2 font-mono text-xs text-slate-600">{active.path}</h2>}
      </>}
      problem={problem}
      status={saving ? 'Saving…' : (untouched ? 'Autosaves' : 'Saved') + ' on this browser'}
      progress={compiling === 'export' && 'Exporting PDF: ' + progress}
      fileItems={[
        { key: 'new', label: 'New file', icon: <FilePlus size={14} />, onSelect: newFile },
        { key: 'import', label: 'Import files…', hint: 'Add .tex, .bib, images and more', icon: <FileUp size={14} />, onSelect: () => uploadRef.current.click() },
        { key: 'folder', label: 'Open folder…', hint: 'Start a project from a folder', icon: <FolderOpen size={14} />, onSelect: () => folderRef.current.click() },
        { key: 'to-export', separator: true },
        { key: 'pdf', label: compiling === 'export' ? 'Exporting…' : 'Export PDF', hint: 'Compile LaTeX and download PDF', icon: <Download size={14} />, disabled: !project.rootPath || Boolean(compiling), onSelect: exportPdf },
        { key: 'zip', label: 'Export project', hint: 'Download all files as .zip', icon: <FileArchive size={14} />, disabled: !project.files.length,
          onSelect: () => run(exportProject) },
        { key: 'to-tools', separator: true },
        { key: 'bibliography', label: 'Bibliography…', hint: 'Manage and insert citations', icon: <BookMarked size={14} />, onSelect: () => setBibliography(true) },
        { key: 'single', label: 'Single document', hint: 'Edit one file without a project', icon: <FileText size={14} />, onSelect: () => location.assign('?mode=document') },
      ]}
      view={<div ref={setViewSlot} />}
      actions={<>
        <div ref={setActionSlot} />
        {ENABLE_SHARING && <ShareButton getProject={() => latest.current} disabled={!project.files.length} />}
        <button type="button" disabled={!project.rootPath || Boolean(compiling)} onClick={previewPdf} aria-label="Preview PDF" title={'Preview the PDF of ' + (project.rootPath ?? 'the project')}
          className="inline-flex h-9 items-center gap-1.5 whitespace-nowrap rounded-md bg-blue-700 px-3 text-sm font-medium text-white hover:bg-blue-800 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-blue-600 disabled:opacity-50">
          <Play size={14} aria-hidden="true" /><span className="hidden sm:inline">Preview PDF</span></button>
      </>} />
    {bibliography && <BibliographyDialog project={project} applyProject={applyStep} sourceRef={sourceRef} onSelectRange={selectRange}
      onClose={() => setBibliography(false)} />}
    <input type="file" ref={folderRef} aria-label="Import project folder" hidden webkitdirectory="" multiple
      onChange={event => {
        const selection = Array.from(event.target.files);
        event.target.value = '';
        if (!selection.length) return;
        void run(async () => {
          const next = await importFolder(selection);
          if (latest.current.files.length && !untouched && !confirm('Replace this project with the selected folder? Export your current project to keep a separate copy.')) return;
          await applyProject(() => { startOver(); return next; });
          setQuery(''); setEditing(null); setSelectionRequest(null);
        });
      }} />
    <input type="file" ref={uploadRef} aria-label="Import project files" hidden multiple onChange={event => {
      const chosen = Array.from(event.target.files);
      event.target.value = '';
      if (chosen.length) void run(async () => importFiles(await Promise.all(chosen.map(file => readProjectFile(file)))));
    }} />
    {message && <div className="flex items-start bg-amber-50 px-4 py-2 text-sm"><p role="alert" className="mr-auto">{message}</p>
      <button type="button" className="ml-2 rounded p-0.5 text-slate-600 hover:bg-amber-100" aria-label="Dismiss message" title="Dismiss" onClick={() => setMessage('')}><X size={16} aria-hidden="true" /></button></div>}
    <main className="flex min-h-0 flex-1 flex-col md:flex-row">
      {filesOpen && <aside aria-label="Project sidebar" className="flex max-h-[45vh] shrink-0 flex-col border-r bg-white md:max-h-none md:w-60">
        <div className="flex items-center gap-0.5 border-b px-2 py-1">
          <h2 className="mr-auto px-1 text-sm font-semibold">Files</h2>
          <button type="button" className={icon} aria-label="New file" title="New file" onClick={newFile}><FilePlus size={17} aria-hidden="true" /></button>
          <button type="button" className={icon} aria-label="Import files" title="Import files" onClick={() => uploadRef.current.click()}><FileUp size={17} aria-hidden="true" /></button>
        </div>
        <div className={'min-h-0 flex-1 space-y-3 overflow-auto p-2 ' + (dropFolder === '' ? 'bg-blue-50 outline outline-2 -outline-offset-2 outline-blue-500' : '')} data-folder="">
          <input className={field} type="search" aria-label="Search project" placeholder="Search project" value={query}
            onChange={event => setQuery(event.target.value)} />
          {query ? <section aria-label="Project search results"><p className="pb-1 text-xs text-slate-600">{matches.length === 200 ? 'First 200 matching lines' : matches.length + ' matching lines'}</p>
            {matches.map(match => <button key={match.path + ':' + match.line} className="block w-full rounded p-1 text-left hover:bg-blue-50"
              onClick={() => selectFile(match.path, match)}><strong className="block break-all text-xs">{match.path}:{match.line}</strong>
              <span className="block truncate text-sm">{match.text}</span></button>)}</section> :
            <ProjectTree files={project.files} activePath={project.activePath} rootPath={project.rootPath} selectFile={selectFile}
              editing={editing} setEditing={setEditing} onCreate={createFile} onMove={move} onDelete={remove} dropFolder={dropFolder} />}
          {!query && <p className={'rounded border border-dashed px-2 py-1.5 text-center text-[11px] ' + (dropFolder === null ? 'border-slate-300 text-slate-600' : 'border-blue-500 text-blue-800')}>
            {dropFolder === null ? 'Drop .tex files or a folder here' : 'Drop into ' + (dropFolder || project.name)}</p>}
        </div>
        <label className="block border-t p-2 text-xs font-medium text-slate-600">Root TeX file
          <select className={field} value={project.rootPath ?? ''} disabled={!project.rootPath}
            onChange={event => { const rootPath = event.target.value; void run(() => applyProject(current => ({ ...current, rootPath }))); }}>
            {!project.rootPath && <option value="">Choose a .tex file</option>}
            {project.files.filter(isTexFile).map(file => <option key={file.path}>{file.path}</option>)}
          </select>
        </label>
      </aside>}
      <section aria-label="Project editor" className="source-pane flex h-[100svh] min-w-0 shrink-0 flex-col md:h-auto md:min-h-0 md:flex-1">
        {!active ? <div className="space-y-3 p-5"><p>This project has no files. Drop .tex files or a folder here, or start with a new file.</p>
          <button type="button" className={button} onClick={newFile}>Create a file</button></div> :
          projectFile ? <Editor key={histories.current.project + active.path} projectFile={projectFile} latexCode={active.content} setLatexCode={editSource} sourceRef={sourceRef}
            // The PDF takes the place of the visual half of Split.
            activeTab={pdfOpen && view === 'both' ? 'latex' : view} setActiveTab={setView}
            selectionRequest={selectionRequest} setSelectionRequest={setSelectionRequest} /> :
            isText ?
              <PlainFileEditor key={histories.current.project + active.path} history={history} inputRef={sourceRef} value={active.content} onChange={editSource}
                selectionRequest={selectionRequest} setSelectionRequest={setSelectionRequest} /> :
              <Asset key={active.path} file={active} />}
      </section>
      {pdfOpen && <section aria-label="Project PDF preview" className="flex h-[80svh] min-w-0 shrink-0 flex-col border-l md:h-auto md:min-h-0 md:flex-1">
        <div className="flex items-center justify-between bg-slate-100 px-3 py-2 text-sm">
          <span role="status">{compiling === 'preview' ? progress : project.rootPath}</span>
          {compiling !== 'preview' && <div className="flex gap-2">
            {preview?.url && <a className={button} href={preview.url} download={project.rootPath.split('/').pop().replace(/\.tex$/i, '') + '.pdf'}>Download PDF</a>}
            <button className={button} onClick={() => setResult(null)}>Close preview</button>
          </div>}
        </div>
        {preview?.error && <p role="alert" className="p-2 text-red-800">{preview.error}</p>}
        {preview?.log && <details open={Boolean(preview.error)} className="px-3 py-2 text-xs"><summary className="cursor-pointer">Compiler log</summary>
          <pre className="max-h-72 overflow-auto whitespace-pre-wrap">{preview.log}</pre></details>}
        {preview?.url && <iframe title="Project PDF" className="min-h-64 w-full flex-1" src={preview.url} />}
      </section>}
    </main>
  </div>;
}
