import { validateProject } from './project';

async function bitmapAsPng(content) {
  const image = await createImageBitmap(new Blob([content], { type: 'image/bmp' }));
  try {
    const canvas = new OffscreenCanvas(image.width, image.height);
    canvas.getContext('2d').drawImage(image, 0, 0);
    const blob = await canvas.convertToBlob({ type: 'image/png' });
    return new Uint8Array(await blob.arrayBuffer());
  } finally { image.close(); }
}

export async function projectBuild(project) {
  validateProject(project);
  if (!project.rootPath) throw new Error('Select a TeX root before compiling.');
  let mainPath = project.rootPath;
  const directory = mainPath.slice(0, mainPath.lastIndexOf('/') + 1);
  const name = mainPath.slice(directory.length);
  let root = project.files.find(file => file.path === mainPath).content;
  const bitmapExtensions = new Set();
  const files = await Promise.all(project.files.map(async file => {
    const extension = file.path.match(/\.bmp$/i)?.[0];
    if (!extension || !(file.content instanceof Uint8Array)) return file;
    try {
      const content = await bitmapAsPng(file.content);
      bitmapExtensions.add(extension);
      return { path: file.path, content };
    } catch { return file; } // An unreadable or unused asset should only fail a build that references it.
  }));
  if (bitmapExtensions.size) {
    const rules = [...bitmapExtensions].map(ext => '\\DeclareGraphicsRule{' + ext + '}{png}{' + ext + '}{}').join('');
    root = '\\AddToHook{package/graphicx/after}{' + rules + '}\n' + root;
  }
  // BusyTeX derives output names by replacing the first literal ".tex" in the basename.
  if (name.indexOf('.tex') !== name.length - 4 || name.startsWith('-')) {
    let stem = 'texure-root';
    while (files.some(file => file.path === directory + stem + '.tex' || file.path.startsWith(directory + stem + '.tex/'))) stem += '_';
    mainPath = directory + stem + '.tex';
    files.push({ path: mainPath, content: root });
  } else if (bitmapExtensions.size) {
    files[files.findIndex(file => file.path === mainPath)] = { path: mainPath, content: root };
  }
  return { files, mainPath };
}
