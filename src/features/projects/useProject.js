import { useCallback, useEffect, useRef, useState } from 'react';
import { createProject, validateProject } from './project';
import { loadProject, saveProject } from './projectStore';
import { starterProject } from './starterProject';

export function useProject() {
  const [project, setProject] = useState(null);
  const [problem, setProblem] = useState('');
  const [saving, setSaving] = useState(false);
  const latest = useRef(null);
  const durable = useRef(null);
  const exported = useRef(null);
  const starter = useRef(null);
  const queue = useRef(Promise.resolve());

  useEffect(() => {
    let open = true;
    loadProject().then(async snapshot => {
      const initial = snapshot.revision ? null : await starterProject();
      if (!open) return;
      // The first save compares with this snapshot, so starter files must not appear in it as already stored.
      durable.current = snapshot;
      starter.current = initial;
      exported.current = initial?.project ?? null;
      latest.current = initial?.project ?? snapshot.project;
      setProject(latest.current);
    }).catch(error => {
      if (!open) return;
      setProblem('Could not recover the project. ' + error.message);
      latest.current = createProject('Untitled project', []);
      exported.current = latest.current;
      setProject(latest.current);
    });
    function warn(event) {
      if (!latest.current || exported.current === latest.current || durable.current?.project === latest.current) return;
      event.preventDefault();
      event.returnValue = '';
    }
    window.addEventListener('beforeunload', warn);
    return () => { open = false; window.removeEventListener('beforeunload', warn); };
  }, []);

  const applyProject = useCallback(async updater => {
    const next = validateProject(updater(latest.current));
    if (next === latest.current) return queue.current;
    latest.current = next;
    setProject(next);
    setSaving(true);
    const work = queue.current.catch(() => {}).then(async () => {
      if (!durable.current) throw new Error('Project recovery is unavailable. Export a copy to keep your work.');
      durable.current = await saveProject(durable.current, next);
      setProblem('');
    });
    queue.current = work;
    try { await work; }
    catch (error) { setProblem(error.message + ' Changes are in this tab.'); throw error; }
    finally { if (queue.current === work) setSaving(false); }
  }, []);

  // Starter content is saved with the first edit. Until then it can be replaced without losing anything.
  const untouched = project && project === starter.current?.project ? starter.current : null;
  return { project, untouched, applyProject, latest, saving, problem, markExported: value => { exported.current = value; } };
}
