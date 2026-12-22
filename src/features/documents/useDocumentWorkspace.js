import { useCallback, useEffect, useRef, useState } from 'react';
import { saveWorkspace, WorkspaceConflict } from './workspaceStore';
import { DRAFT_VERSION } from './workspace';

const AUTOSAVE_INTERVAL = 750;
const same = (a, b) => a?.name === b?.name && a?.source === b?.source;

export function useDocumentWorkspace(doc, initialWorkspace) {
  const [workspace, setWorkspace] = useState(initialWorkspace);
  const [problem, setProblem] = useState(initialWorkspace ? '' : 'Browser storage is unavailable. Download a copy to keep your work.');
  const [pending, setPending] = useState(false);
  const current = useRef(initialWorkspace);
  const latest = useRef(doc);
  const settled = useRef(doc);
  const starterDocument = useRef(initialWorkspace?.draft ? null : doc);
  const exported = useRef(null);
  const queue = useRef(Promise.resolve());
  const failed = useRef(!initialWorkspace);
  const autoQueued = useRef(false);
  const pendingCount = useRef(0);
  latest.current = doc;

  const transact = useCallback((action, apply) => {
    pendingCount.current += 1;
    setPending(true);
    const run = queue.current.then(async () => {
      if (!current.current || failed.current) return false;
      try {
        const command = typeof action === 'function' ? action() : action;
        if (!command) return false;
        if (command.type === 'restore' && (command.id === DRAFT_VERSION ? !current.current.draft :
          !current.current.versions.some((entry) => entry.id === command.id))) {
          setProblem('This version is no longer available. Close and reopen history to select another.');
          return false;
        }
        const next = await saveWorkspace(current.current.revision, command);
        current.current = next;
        setWorkspace(next);
        if (command.type === 'draft' || command.type === 'switch' || (command.type === 'toggle' && command.enabled)) settled.current = command.doc;
        apply?.(next);
        setProblem('');
        return true;
      } catch (error) {
        failed.current = true;
        setProblem(error instanceof WorkspaceConflict ? 'Another tab saved a newer draft. Download this copy before reloading.' :
          'Could not save to this browser. Download a copy to keep your work.');
        return false;
      }
    });
    queue.current = run;
    void run.finally(() => {
      pendingCount.current -= 1;
      if (pendingCount.current === 0) setPending(false);
    });
    return run;
  }, []);

  const flush = useCallback(() => {
    if (!current.current?.enabled || failed.current || autoQueued.current || same(latest.current, settled.current)) return;
    autoQueued.current = true;
    void transact(() => !current.current.enabled || same(latest.current, settled.current) ? null :
      { type: 'draft', doc: latest.current }).finally(() => { autoQueued.current = false; });
  }, [transact]);

  const dirty = Boolean(workspace?.enabled && !same(doc, settled.current));
  useEffect(() => {
    if (!dirty || problem) return;
    const timer = setInterval(flush, AUTOSAVE_INTERVAL);
    return () => clearInterval(timer);
  }, [dirty, flush, problem]);

  useEffect(() => {
    const warn = (event) => {
      if (same(latest.current, exported.current) || (!pendingCount.current && same(latest.current, settled.current))) return;
      event.preventDefault();
      event.returnValue = '';
    };
    window.addEventListener('beforeunload', warn);
    return () => window.removeEventListener('beforeunload', warn);
  }, []);

  useEffect(() => {
    const onHide = () => { if (document.visibilityState === 'hidden') flush(); };
    document.addEventListener('visibilitychange', onHide);
    window.addEventListener('pagehide', flush);
    return () => {
      document.removeEventListener('visibilitychange', onHide);
      window.removeEventListener('pagehide', flush);
    };
  }, [flush]);

  return {
    workspace, problem, dirty, pending,
    clearProblem: () => { if (!failed.current) setProblem(''); },
    toggle: () => transact(() => ({ type: 'toggle', enabled: !current.current.enabled, doc: latest.current })),
    snapshot: () => transact(() => ({ type: 'snapshot', doc: latest.current })),
    restore: (version, apply) => transact(() => ({ type: 'restore', id: version.id, doc: latest.current,
      selectedDraft: version.id === DRAFT_VERSION ? { at: version.at, doc: version.doc } : undefined }), () => {
      settled.current = version.doc;
      apply(version.doc);
    }),
    switchDocument: (nextDoc, apply) => transact(() => ({ type: 'switch', doc: nextDoc,
      previous: same(latest.current, starterDocument.current) ? null : latest.current }), () => {
      latest.current = nextDoc;
      apply();
    }),
    markExported: (value) => { exported.current = value; },
  };
}
