export function validatePath(path) {
  if (typeof path !== 'string' || /[\\:\p{Cc}\uD800-\uDFFF]/u.test(path) ||
      path.split('/').some(part => !part || part === '.' || part === '..')) {
    throw new Error('Enter a relative path with a filename. Empty components, backslashes and parent paths are invalid.');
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
  return createProject(project.name, [...project.files, ...files], project.rootPath, files[0].path);
}

export function moveFile(project, from, to) {
  const file = project.files.find(entry => entry.path === from);
  if (!file) throw new Error('File no longer exists: ' + from);
  if (to === from) return project;
  const files = project.files.map(entry => entry === file ? { ...file, path: to } : entry);
  const root = project.rootPath === from ? (isTexFile({ ...file, path: to }) ? to : null) : project.rootPath;
  return createProject(project.name, files, root, project.activePath === from ? to : project.activePath);
}

export function deleteFile(project, path) {
  const files = project.files.filter(file => file.path !== path);
  return createProject(project.name, files, project.rootPath === path ? null : project.rootPath,
    project.activePath === path ? null : project.activePath);
}

export function searchProject(files, query, limit = 200) {
  const matches = [];
  if (!query) return matches;
  const pattern = new RegExp(query.replace(/[.*+?^$\x7b\x7d()|[\]\\]/g, '\\$&'), 'iu');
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
  const files = Array.from(selection);
  const name = files[0]?.webkitRelativePath.split('/')[0];
  if (!name) throw new Error('Choose a folder containing files.');
  const prefix = name + '/';
  const entries = await Promise.all(files.map(file => {
    if (!file.webkitRelativePath.startsWith(prefix)) throw new Error('Files must come from the same folder.');
    return readProjectFile(file, file.webkitRelativePath.slice(prefix.length));
  }));
  return createProject(name, entries);
}
