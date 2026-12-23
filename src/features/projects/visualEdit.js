import { replaceDocumentBody, splitLatexDocument } from '../../lib/latex';
import { declaredPackages, ensureListingPreamble, ensureUsePackagesInPreamble, inferRequiredPackages } from '../../lib/preamble';
import { createProject } from './project';

const imageTypes = { png: 'image/png', jpg: 'image/jpeg', jpeg: 'image/jpeg', gif: 'image/gif', bmp: 'image/bmp', webp: 'image/webp', svg: 'image/svg+xml' };
const rootFolder = project => (project.rootPath ?? '').replace(/[^/]*$/, '');

// The class, style files and preamble files that the root document loads, directly or through each other.
function loadedText(project, source, seen = new Set()) {
  const names = source.replace(/\\[%\\]|%.*/g, part => part[0] === '%' ? '' : part)
    .matchAll(/\\(?:input|usepackage|RequirePackage|documentclass|LoadClass)\s*(?:\[[^\]]*\]\s*)?\{([^{}]+)\}/g);
  let text = '';
  for (const name of Array.from(names, match => match[1].split(',')).flat()) {
    const path = rootFolder(project) + name.trim().replace(/^\.\//, '');
    const file = project.files.find(entry => [path, path + '.tex', path + '.sty', path + '.cls'].includes(entry.path));
    if (typeof file?.content !== 'string' || seen.has(file)) continue;
    seen.add(file);
    text += file.content + '\n' + loadedText(project, file.content, seen);
  }
  return text;
}

// The root document loads every package, including those a chapter needs. Packages that a style file or an included
// preamble already declares stay under its control.
export function addRequiredPackages(project, body) {
  const required = inferRequiredPackages(body);
  if (!required.length) return project;
  const root = project.files.find(file => file.path === project.rootPath);
  const { preamble } = splitLatexDocument(root?.content ?? '');
  if (!preamble) return project;
  const elsewhere = declaredPackages(loadedText(project, preamble));
  const packages = required.filter(name => !elsewhere.has(name));
  let managed = ensureUsePackagesInPreamble(preamble, packages);
  if (packages.includes('listings')) managed = ensureListingPreamble(managed, body);
  if (managed === preamble) return project;
  const content = managed + root.content.slice(preamble.length);
  return { ...project, files: project.files.map(file => file === root ? { ...file, content } : file) };
}

// Undo gives the root file the earlier text `content`. Returns it with the packages that this would take away although
// the project still needs them.
export function keepPackages(project, content) {
  const root = project.files.find(file => file.path === project.rootPath);
  const kept = declaredPackages(splitLatexDocument(content).preamble);
  const lost = Array.from(declaredPackages(splitLatexDocument(root.content).preamble)).filter(name => !kept.has(name));
  const restored = { ...project, files: project.files.map(file => file === root ? { ...file, content } : file) };
  if (!lost.length) return content;
  return restored.files.reduce((current, { path, content }) => {
    if (typeof content !== 'string' || !/\.tex$/i.test(path)) return current;
    const { preamble, body } = splitLatexDocument(content);
    if (preamble && path !== project.rootPath) return current;
    return inferRequiredPackages(body).some(name => lost.includes(name)) ? addRequiredPackages(current, body) : current;
  }, restored).files.find(file => file.path === project.rootPath).content;
}

// A chapter that the root loads with \input has no preamble. Wrapping it in a document of its own would break the build.
export function editDocumentBody(project, path, body) {
  const file = project.files.find(entry => entry.path === path);
  const source = file.content;
  const whole = path === project.rootPath || splitLatexDocument(source).preamble;
  const content = whole ? replaceDocumentBody(source, body) :
    source.trim() ? /^\s*/.exec(source)[0] + body + /\s*$/.exec(source)[0] : body + '\n';
  return addRequiredPackages({ ...project, files: project.files.map(entry => entry === file ? { ...file, content } : entry) }, body);
}

// LaTeX resolves image paths from the root document's folder and lets the author omit the extension.
export function findImage(project, reference) {
  const parts = [];
  for (const part of (rootFolder(project) + reference).split('/')) {
    if (part === '..') { if (!parts.length) return; parts.pop(); }
    else if (part && part !== '.') parts.push(part);
  }
  const path = parts.join('/');
  for (const candidate of [path, path + '.png', path + '.jpg', path + '.jpeg']) {
    const file = project.files.find(entry => entry.path === candidate);
    const type = imageTypes[/\.([^./]+)$/.exec(candidate)?.[1].toLowerCase()];
    if (file && type) return { content: file.content, type };
  }
}

export function addImage(project, name, content) {
  const safe = text => text.replace(/[^A-Za-z0-9_-]+/g, '-').replace(/^-+|-+$/g, '');
  const dot = name.lastIndexOf('.');
  const stem = safe(dot < 0 ? name : name.slice(0, dot)) || 'image';
  const extension = dot < 0 ? '' : '.' + safe(name.slice(dot + 1));
  const taken = new Set(project.files.map(file => file.path));
  let reference;
  let copy = 0;
  do {
    reference = 'images/' + stem + (copy ? '-' + copy : '') + extension;
    copy++;
  } while (taken.has(rootFolder(project) + reference));
  const files = [...project.files, { path: rootFolder(project) + reference, content }];
  return { reference, project: createProject(project.name, files, project.rootPath, project.activePath) };
}
