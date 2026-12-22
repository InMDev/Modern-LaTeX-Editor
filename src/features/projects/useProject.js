import { useCallback, useEffect, useRef, useState } from 'react';
import { createProject, validateProject } from './project';
import { loadProject, saveProject } from './projectStore';

export function useProject() {
  const [project, setProject] = useState(null);
  const [problem, setProblem] = useState('');
  const [saving, setSaving] = useState(false);
  const latest = useRef(null);
  const durable = useRef(null);
  const exported = useRef(null);
  const queue = useRef(Promise.resolve());

  useEffect(() => {
    let open = true;
    loadProject().then(snapshot => {
      if (!open) return;
      durable.current = snapshot;
      latest.current = snapshot.project;
      setProject(snapshot.project);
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

  return { project, applyProject, latest, saving, problem, markExported: value => { exported.current = value; } };
}
