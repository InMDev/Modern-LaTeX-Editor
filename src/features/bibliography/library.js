import { documentOutline } from '../../lib/customLatex';
import { editEntry, parseBib, validCitationKey } from './bibtex';

const isBib = path => /\.bib$/i.test(path);
const isTex = path => /\.tex$/i.test(path);
const rootDir = path => path.slice(0, path.lastIndexOf('/') + 1);
export const defaultBibPath = project => project.files.find(file => isBib(file.path))?.path || rootDir(project.rootPath || '') + 'references.bib';

export function readLibrary(project) {
  const entries = new Map();
  const citations = new Map();
  const inline = new Set();
  const byPath = new Map();
  let allCited = false;
  for (const { path, content } of project.files) {
    if (isBib(path)) {
      if (typeof content !== 'string') throw new Error(`Open ${path} as a UTF-8 bibliography.`);
      let parsed;
      try { parsed = parseBib(content); } catch (error) { throw new Error(`${path} — ${error.message}`); }
      for (const entry of parsed.entries) {
        if (entries.has(entry.key)) throw new Error(`Duplicate citation key "${entry.key}" in ${entries.get(entry.key).path} and ${path}. Edit the .bib source to resolve it.`);
        entries.set(entry.key, { ...entry, path });
      }
    } else if (isTex(path) && typeof content === 'string') {
      const outline = documentOutline(content, true);
      byPath.set(path, outline.directives);
      for (const link of outline.links) {
        if (link.kind === 'bibliography') inline.add(link.name);
        if (link.kind !== 'citation') continue;
        if (link.command === 'nocite' && link.name === '*') { allCited = true; continue; }
        if (!validCitationKey(link.name)) continue;
        if (!citations.has(link.name)) citations.set(link.name, []);
        citations.get(link.name).push({ ...link, path });
      }
    }
  }
  const missing = [...citations.keys()].filter(key => !entries.has(key) && !inline.has(key));
  return { entries, citations, directives: rootDirectives(project.rootPath, byPath), missing, allCited, inline };
}

// TeX resolves ordinary input paths from the root document's working directory.
function rootDirectives(root, byPath) {
  const result = [];
  const visited = new Set();
  const paths = [root];
  while (paths.length) {
    const path = paths.pop();
    if (!byPath.has(path) || visited.has(path)) continue;
    visited.add(path);
    for (const d of byPath.get(path)) {
      result.push({ ...d, path });
      if (!['input', 'include', 'subfile'].includes(d.command)) continue;
      const parts = [];
      for (const part of (rootDir(root) + d.argument.trim()).split('/')) {
        if (part === '..') parts.pop();
        else if (part !== '.' && part) parts.push(part);
      }
      const candidate = parts.join('/');
      paths.push(byPath.has(candidate) ? candidate : candidate + '.tex');
    }
  }
  return result;
}

export function bibliographyBackend(files, rootPath) {
  if (!files.some(file => isBib(file.path))) return false;
  const byPath = new Map(files.filter(file => isTex(file.path) && typeof file.content === 'string')
    .map(file => [file.path, documentOutline(file.content, true).directives]));
  const directives = rootDirectives(rootPath, byPath);
  const packageCommand = directives.find(d => ['usepackage', 'RequirePackage'].includes(d.command) && d.argument.split(',').some(name => name.trim() === 'biblatex'));
  if (packageCommand) {
    const file = files.find(f => f.path === packageCommand.path);
    const options = file.content.slice(packageCommand.start, packageCommand.end);
    if (!/\bbackend\s*=\s*bibtex(8)?\b/i.test(options)) throw new Error('This document uses BibLaTeX with Biber. Export the project and build it with Biber locally.');
    return true;
  }
  return directives.some(d => d.command === 'bibliography');
}

function replaceFile(project, path, content) {
  const existing = project.files.some(file => file.path === path);
  const files = existing ? project.files.map(file => file.path === path ? { ...file, content } : file) : [...project.files, { path, content }];
  return { ...project, files, activePath: project.activePath || path };
}

function appendDatabase(project, path, text) {
  const old = project.files.find(file => file.path === path)?.content || '';
  return replaceFile(project, path, old ? old + (old.endsWith('\n') ? '\n' : '\n\n') + text : text);
}

function relativeResource(root, path) {
  const from = rootDir(root).split('/').filter(Boolean);
  const to = path.split('/');
  while (from.length && from[0] === to[0]) { from.shift(); to.shift(); }
  return '../'.repeat(from.length) + to.join('/');
}

function connectDatabase(project, path, directives, onInsert) {
  if (!project.rootPath) return project;
  const resource = relativeResource(project.rootPath, path);
  const bibName = resource.replace(/\.bib$/i, '');
  const names = command => command.argument.split(',').map(name => name.trim().replace(/^\.\//, '').replace(/\.bib$/i, ''));
  const linked = directives.some(d => ['bibliography', 'addbibresource'].includes(d.command) && names(d).includes(bibName));
  if (!linked && /[#$%&{},^~\\]/.test(resource)) throw new Error('Rename the bibliography file to a TeX-safe path before linking it.');
  const biblatex = directives.some(d => d.command === 'addbibresource' || (['usepackage', 'RequirePackage'].includes(d.command) && names(d).includes('biblatex')));
  const root = project.files.find(file => file.path === project.rootPath);
  const end = directives.find(d => d.command === 'end' && d.path === root.path)?.start;
  const at = end ?? root.content.length;
  const eol = root.content.match(/\r\n|\r|\n/)?.[0] || '\n';
  const insert = (file, offset, text) => {
    onInsert?.(file.path, offset, text.length);
    return replaceFile(project, file.path, file.content.slice(0, offset) + text + file.content.slice(offset));
  };
  if (biblatex) {
    if (!directives.some(d => d.command === 'printbibliography')) project = insert(root, at, eol + '\\printbibliography' + eol);
    if (!linked) {
      const begin = directives.find(d => d.command === 'begin' && d.path === root.path)?.start ?? 0;
      project = insert(project.files.find(f => f.path === root.path), begin, '\\addbibresource{' + resource + '}' + eol);
    }
  } else {
    const bib = directives.find(d => d.command === 'bibliography');
    if (!linked && bib) {
      const file = project.files.find(f => f.path === bib.path);
      project = insert(file, bib.end - 1, (bib.argument.trim() ? ',' : '') + bibName);
    }
    const style = directives.some(d => d.command === 'bibliographystyle') ? '' : '\\bibliographystyle{plain}' + eol;
    const commands = style + (!bib ? '\\bibliography{' + bibName + '}' + eol : '');
    if (commands) {
      const fresh = project.files.find(f => f.path === root.path);
      const shift = bib?.path === root.path && bib.end <= at ? fresh.content.length - root.content.length : 0;
      project = insert(fresh, at + shift, eol + commands);
    }
  }
  return project;
}

export function importDatabase(project, path, text) {
  const library = readLibrary(project);
  const imported = parseBib(text);
  if (!imported.entries.length && !imported.directives) throw new Error('No BibTeX or BibLaTeX entries found.');
  const keys = new Set([...library.entries.keys(), ...library.inline]);
  for (const { key } of imported.entries) {
    if (keys.has(key)) throw new Error(`Citation key "${key}" already exists. No entries were imported.`);
    keys.add(key);
  }
  return connectDatabase(appendDatabase(project, path, text), path, library.directives);
}

function updateSpans(source, spans, nextKey) {
  let start = 0;
  const parts = [];
  for (const span of spans.sort((a, b) => a.start - b.start)) {
    parts.push(source.slice(start, span.start), nextKey);
    start = span.end;
  }
  parts.push(source.slice(start));
  return parts.join('');
}

// BibTeX and BibLaTeX also reference record keys in these literal relationship fields.
const relationFields = ['crossref', 'xref', 'xdata', 'related', 'entryset'];

function renameRelationships(source, oldKey, newKey) {
  const spans = [];
  for (const entry of parseBib(source).entries) {
    for (const name of relationFields) {
      const field = entry.fields.get(name);
      if (!field?.wrapped) continue;
      for (const part of field.text.matchAll(/[^,\s]+/g)) {
        if (part[0] !== oldKey) continue;
        const start = field.start + 1 + part.index;
        spans.push({ start, end: start + oldKey.length });
      }
    }
  }
  return spans.length ? updateSpans(source, spans, newKey) : source;
}

export function saveEntry(project, path, before, draft) {
  const library = readLibrary(project);
  const current = before && library.entries.get(before.key);
  if (before && (current?.raw !== before.raw || current?.path !== path)) throw new Error('This entry changed. Reopen it to edit the latest version.');
  if (draft && draft.key !== before?.key && (library.entries.has(draft.key) || library.inline.has(draft.key))) throw new Error(`Citation key "${draft.key}" already exists.`);
  if (!draft && !before) throw new Error('Select an entry to delete.');
  const raw = draft ? editEntry(current, draft) : '';
  if (!before) return connectDatabase(appendDatabase(project, path, raw + '\n'), path, library.directives);
  const rename = draft && before.key !== draft.key;
  const uses = new Map();
  if (rename) {
    for (const link of library.citations.get(before.key) || []) {
      if (!uses.has(link.path)) uses.set(link.path, []);
      uses.get(link.path).push({ start: link.keyStart, end: link.keyEnd });
    }
  }
  const files = project.files.map(file => {
    let content = file.content;
    if (file.path === path) content = content.slice(0, current.start) + raw + content.slice(current.end);
    if (rename && isBib(file.path)) content = renameRelationships(content, before.key, draft.key);
    if (uses.has(file.path)) content = updateSpans(content, uses.get(file.path), draft.key);
    return content === file.content ? file : { ...file, content };
  });
  return { ...project, files };
}

export function insertCitation(project, selection, key) {
  const library = readLibrary(project);
  const entry = library.entries.get(key);
  if (!entry) throw new Error('This bibliography entry no longer exists.');
  const { path, source, start, end } = selection;
  const current = project.files.find(file => file.path === path);
  if (!isTex(path) || current?.content !== source || project.activePath !== path) throw new Error('The source changed. Place the caret again before inserting a citation.');
  const command = '\\cite{' + key + '}';
  if (!Number.isInteger(start) || !Number.isInteger(end) || start < 0 || end < start || end > source.length) throw new Error('Place the caret in the source before inserting a citation.');
  const next = replaceFile(project, path, source.slice(0, start) + command + source.slice(end));
  let caret = start + command.length;
  const linked = connectDatabase(next, entry.path, readLibrary(next).directives, (editedPath, at, length) => {
    if (path === editedPath && at < caret) caret += length;
  });
  return { project: linked, caret };
}
