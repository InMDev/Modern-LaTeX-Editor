export function validatePath(path) {
  if (typeof path !== 'string' || /[\\:\p{Cc}\uD800-\uDFFF]/u.test(path) ||
      path.split('/').some(part => !part || part === '.' || part === '..')) {
    throw new Error('"' + path + '" cannot be used as a file name. Use a name such as intro.tex or chapters/intro.tex, without backslashes, colons or "..".');
  }
  return path;
}

export const isTexFile = file => typeof file.content === 'string' && /\.tex$/i.test(file.path);

export function validateProject(project) {
  if (!project || typeof project.name !== 'string' || !project.name || project.name.includes('/') ||
      !Array.isArray(project.files)) throw new Error('Invalid project.');
  validatePath(project.name);
  const paths = new Set();
  for (const { path, content } of project.files) {
    validatePath(path);
    if (paths.has(path)) throw new Error('File already exists: ' + path);
    if (typeof content !== 'string' && !(content instanceof Uint8Array)) throw new Error('Invalid file data: ' + path);
    paths.add(path);
  }
  for (const path of paths) {
    for (let slash = path.indexOf('/'); slash !== -1; slash = path.indexOf('/', slash + 1)) {
      if (paths.has(path.slice(0, slash))) throw new Error('A file already occupies this folder path: ' + path.slice(0, slash));
    }
  }
  const roots = project.files.filter(isTexFile);
  if (roots.length ? !roots.some(file => file.path === project.rootPath) : project.rootPath !== null) {
    throw new Error('Choose an existing TeX file as the root.');
  }
  if (paths.size ? !paths.has(project.activePath) : project.activePath !== null) throw new Error('Select an existing file.');
  return project;
}

export function createProject(name, files, rootPath, activePath) {
  const tex = files.filter(isTexFile);
  const root = rootPath ?? (tex.find(file => file.path === 'main.tex') ||
    tex.find(file => /(?:^|\n)\s*\\documentclass\b/.test(file.content)) || tex[0])?.path ?? null;
  return validateProject({ name, files, rootPath: root, activePath: activePath ?? root ?? files[0]?.path ?? null });
}

export function addFiles(project, files) {
  if (!files.length) return project;
  return createProject(project.name, [...project.files, ...files], project.rootPath, (files.find(isTexFile) ?? files[0]).path);
}

// A path of a folder stands for everything in it.
const covers = (path, other) => other === path || other.startsWith(path + '/');

export function moveFile(project, from, to) {
  if (!project.files.some(file => covers(from, file.path))) throw new Error('File no longer exists: ' + from);
  if (to === from) return project;
  if (to.startsWith(from + '/') && !project.files.some(file => file.path === from)) throw new Error('A folder cannot move into itself.');
  const moved = path => covers(from, path) ? to + path.slice(from.length) : path;
  const files = project.files.map(file => covers(from, file.path) ? { ...file, path: moved(file.path) } : file);
  const root = files.find((file, i) => project.files[i].path === project.rootPath);
  return createProject(project.name, files, root && isTexFile(root) ? root.path : null, moved(project.activePath));
}

export function deleteFile(project, path) {
  const kept = file => file !== null && !covers(path, file) ? file : null;
  return createProject(project.name, project.files.filter(file => kept(file.path)), kept(project.rootPath), kept(project.activePath));
}

// The path that a name typed in the sidebar stands for. A name can start with folders, and "/" starts at the top.
export function namedPath(input, folder, extension) {
  const typed = input.trim();
  const path = typed.startsWith('/') ? typed.slice(1) : (folder && folder + '/') + typed;
  const name = path.split('/').pop();
  return name && !name.includes('.') ? path + extension : path;
}

// What the system and version control keep in a folder is not part of the document.
export const isClutter = path => path.split('/').some(part => /^(?:\.DS_Store|Icon\r|\.git|\.svn|__MACOSX|Thumbs\.db)$/.test(part));

export function searchProject(files, query, limit = 200) {
  const matches = [];
  if (!query) return matches;
  const pattern = new RegExp(query.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), 'iu');
  for (const { path, content } of files) {
    if (typeof content !== 'string') continue;
    let line = 0;
    for (const match of content.matchAll(/([^\r\n]*)(?:\r\n?|\n|$)/g)) {
      line++;
      const found = pattern.exec(match[1]);
      if (!found) continue;
      const start = match.index + found.index;
      matches.push({ path, line, start, end: start + found[0].length, text: match[1] });
      if (matches.length === limit) return matches;
    }
  }
  return matches;
}

export async function readProjectFile(file, path = file.name) {
  validatePath(path);
  const bytes = new Uint8Array(await file.arrayBuffer());
  if (!/\.(?:png|jpe?g|gif|bmp|webp|pdf|zip|gz|woff2?|otf|ttf)$/i.test(path)) {
    try {
      const content = new TextDecoder('utf-8', { fatal: true, ignoreBOM: true }).decode(bytes);
      if (!/[\x00-\x08\x0e-\x1f]/.test(content)) return { path, content };
    } catch { /* Keep non-UTF-8 input byte-for-byte. */ }
  }
  return { path, content: bytes };
}

export async function importFolder(selection) {
  const files = Array.from(selection).filter(file => !isClutter(file.webkitRelativePath));
  const name = files[0]?.webkitRelativePath.split('/')[0];
  if (!name) throw new Error('Choose a folder containing files.');
  const prefix = name + '/';
  const entries = await Promise.all(files.map(file => {
    if (!file.webkitRelativePath.startsWith(prefix)) throw new Error('Files must come from the same folder.');
    return readProjectFile(file, file.webkitRelativePath.slice(prefix.length));
  }));
  return createProject(name, entries);
}
