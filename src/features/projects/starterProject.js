import { DEFAULT_LATEX } from '../../constants/math';
import { DEFAULT_NAME } from '../documents/workspace';
import { loadWorkspace } from '../documents/workspaceStore';
import { createProject } from './project';

// A browser without a saved project opens a copy of its autosaved single document, or the sample document.
export async function starterProject() {
  const draft = (await loadWorkspace().catch(() => null))?.draft?.doc;
  if (!draft) {
    return { sample: true, project: createProject('Untitled project', [{ path: 'main.tex', content: DEFAULT_LATEX }]) };
  }
  const name = draft.name === DEFAULT_NAME ? 'Untitled project' : draft.name;
  try {
    const { documentProject } = await import('../sharing/sharedProject');
    return { sample: false, project: await documentProject(name, draft.source) };
  } catch { // A missing image should not hide the text.
    return { sample: false, project: createProject(name, [{ path: 'main.tex', content: draft.source }]) };
  }
}
