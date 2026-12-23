import { isTexFile, validateProject } from './project';
import { LISTING_DEFAULTS } from '../../lib/preamble';
import mintedPackage from './minted.sty?raw';

// pdfTeX knows a PNG or JPEG file by its first bytes, whatever its name. It cannot read these other kinds.
function browserImageType(path, content) {
  const text = (from, to) => String.fromCharCode(...content.subarray(from, to));
  if (text(0, 4) === 'GIF8') return 'image/gif';
  if (text(0, 2) === 'BM') return 'image/bmp';
  if (text(0, 4) === 'RIFF' && text(8, 12) === 'WEBP') return 'image/webp';
  return /\.svg$/i.test(path) ? 'image/svg+xml' : null;
}

async function asPng(content, type) {
  const url = URL.createObjectURL(new Blob([content], { type }));
  try {
    const image = new Image();
    image.src = url;
    await image.decode();
    const canvas = document.createElement('canvas');
    // A drawing has no pixels of its own, so it gets enough of them for print.
    const scale = type === 'image/svg+xml' ? 4 : 1;
    canvas.width = image.naturalWidth * scale;
    canvas.height = image.naturalHeight * scale;
    canvas.getContext('2d').drawImage(image, 0, 0, canvas.width, canvas.height);
    const blob = await new Promise(resolve => canvas.toBlob(resolve, 'image/png'));
    return new Uint8Array(await blob.arrayBuffer());
  } finally { URL.revokeObjectURL(url); }
}

const NATIVE_IMAGE = /\.(?:png|jpe?g)$/i;
const OTHER_IMAGE = /\.(?:webp|gif|bmp|svg)$/i;
const isNativeImage = content => [[0x89, 0x50, 0x4e, 0x47], [0xff, 0xd8, 0xff]].some(magic => magic.every((byte, i) => content[i] === byte));

// Gives pictures that only browsers can read as PNG data under their own name, and the TeX code that accepts the names.
async function prepareImages(files) {
  const extensions = new Set();
  const prepared = await Promise.all(files.map(async file => {
    const type = file.content instanceof Uint8Array ? browserImageType(file.path, file.content) :
      /\.svg$/i.test(file.path) ? 'image/svg+xml' : null;
    if (file.content instanceof Uint8Array && isNativeImage(file.content) && OTHER_IMAGE.test(file.path)) {
      extensions.add(/\.[^.]+$/.exec(file.path)[0]); // Only its name is that of another kind.
      return file;
    }
    if (!type) return file;
    try {
      const content = await asPng(file.content, type);
      if (!NATIVE_IMAGE.test(file.path)) extensions.add(/\.[^./]+$/.exec(file.path)?.[0]);
      return { path: file.path, content };
    } catch { return file; } // An unreadable or unused asset should only fail a build that references it.
  }));
  extensions.delete(undefined);
  const known = '\\csname Gin@extensions\\endcsname';
  const code = extensions.size ? '\\AddToHook{package/graphicx/after}{' +
    [...extensions].map(ext => '\\DeclareGraphicsRule{' + ext + '}{png}{' + ext + '}{}').join('') +
    '\\expandafter\\edef' + known + '{' + known + [...extensions].map(ext => ',' + ext).join('') + '}}' : '';
  return { files: prepared, code };
}

// Comments, code, addresses and other literal text are no commands. This blanks them and keeps every position.
const LITERAL = /\\begin\{(verbatim\*?|Verbatim|lstlisting|minted\*?|comment)\}([\s\S]*?)(?:\\end\{\1\}|$)|\\(?:verb\*?|lstinline(?:\[[^\][]*\])?|mintinline(?:\[[^\][]*\])?\{[^{}]*\})([^\sA-Za-z*{[])[^\r\n]*?\3|\\(?:url|href|path)\{[^{}]*\}|\\[\s\S]|%[^\r\n]*/g;
const blank = text => text.replace(/[^\r\n]/g, ' ');
const activeText = text => text.replace(LITERAL, (part, environment, code) => {
  if (environment) return '\\begin{' + environment + '}' + blank(code) + blank(part.slice(environment.length + 8 + code.length));
  const command = /^\\[A-Za-z]+/.exec(part)?.[0] ?? '';
  return command + blank(part.slice(command.length));
});

// Older Texure drafts can hold these commands, which LaTeX rejects.
const REPAIRS = [
  [/\\(?:textcolor|colorbox)\{transparent\}/gi, () => ''],
  [/\\(textcolor|colorbox)\{#([0-9a-f]{3}|[0-9a-f]{6})\}/gi, (_, command, hex) =>
    '\\' + command + '[HTML]{' + (hex.length === 3 ? hex.replace(/./g, '$&$&') : hex).toUpperCase() + '}'],
  [/(\\begin\{lstlisting\}\[[^\][\r\n]*?language\s*=\s*)(\[[^\][\r\n]*\][^\],\r\n]*)/gi, (_, start, language) => start + '{' + language + '}'],
];
function repair(source) {
  return REPAIRS.reduce((text, [pattern, replacement]) => {
    // A pattern has to begin at a command that is not blank. What follows can be code, such as the options of a listing.
    const active = activeText(text);
    return text.replace(pattern, (...match) => {
      const at = match.at(-2);
      return active[at] === '\\' && active[at + 1] === text[at + 1] ? replacement(...match) : match[0];
    });
  }, source);
}

// The commands that make the build load a package if they are not defined. hyperref wants to come after the others.
const PACKAGES = new Map(Object.entries({
  graphicx: ['includegraphics'], xcolor: ['textcolor', 'colorbox'], ragged2e: ['justify', 'justifying'], multicol: ['multicols'],
  listings: ['lstlisting', 'lstinline', 'lstinputlisting'], minted: ['minted', 'mintinline', 'mint', 'inputminted'],
  tikz: ['tikzpicture', 'tikz'], hyperref: ['href', 'hyperref'], url: ['url'],
}));
const PLAIN_LANGUAGES = /\blanguage\s*=\s*\{?\s*(JavaScript|TypeScript|Rust|JSON|YAML|CSS)\b/gi;

// The TeX files that the root reads, directly or through each other. A name that a macro puts together is not followed.
function readFiles(project) {
  const stem = path => path.trim().split('/').pop().replace(/\.tex$/i, '');
  const waiting = new Set(project.files.filter(isTexFile));
  const texts = [];
  const visit = file => {
    waiting.delete(file);
    const text = activeText(file.content);
    texts.push(text);
    const names = new Set(Array.from(text.matchAll(/\{([^{}]*)\}|\\input\s+([^\s{}\\]+)/g), match => (match[1] ?? match[2]).split(',')).flat().map(stem));
    for (const next of waiting) if (waiting.has(next) && names.has(stem(next.path))) visit(next);
  };
  visit(project.files.find(file => file.path === project.rootPath));
  return texts.join('\n');
}

// Returns the files as LaTeX can read them, and TeX code for the start of the root. The code loads a package that the
// text uses only when the document has not defined its commands by the end of the preamble.
function prepareTex(project) {
  const active = readFiles(project);
  const root = project.files.find(file => file.path === project.rootPath);
  if (!activeText(root.content).trim()) {
    throw new Error(project.rootPath + ' has no text yet. Write something in it, or choose another Root TeX file.');
  }
  const commands = new Set(Array.from(active.matchAll(/\\(?:begin\s*\{\s*)?([A-Za-z]+)/g), match => match[1]));
  const missing = Array.from(PACKAGES).flatMap(([name, names]) => names.filter(command => commands.has(command)).map(command =>
    '\\csname @ifundefined\\endcsname{' + command + '}{\\RequirePackage{' + name + '}' + (name === 'listings' ? LISTING_DEFAULTS : '') + '}{}'));
  let code = missing.length ? '\\AddToHook{begindocument/before}{' + missing.join('') + '}' : '';
  const texts = project.files.filter(file => typeof file.content === 'string');
  const languages = new Set(texts.flatMap(file => Array.from(file.content.matchAll(PLAIN_LANGUAGES), match => match[1].toLowerCase())));
  if (languages.size) {
    code += '\\AddToHook{package/listings/after}{' + Array.from(languages, name => '\\lstdefinelanguage{' + name + '}{}').join('') + '}';
  }
  // Text without a document around it, like a first note or a chapter on its own.
  const fragment = !/\\document(?:class|style)(?![A-Za-z])|\\begin\s*\{document\}/.test(active);
  const files = project.files.map(file => {
    if (!isTexFile(file)) return file;
    const content = repair(file.content);
    if (fragment && file === root) return { ...file, content: '\\documentclass{article}\\begin{document}' + content + '\n\\end{document}\n' };
    return content === file.content ? file : { ...file, content };
  });
  const minted = project.rootPath.slice(0, project.rootPath.lastIndexOf('/') + 1) + 'minted.sty';
  if (texts.some(file => file.content.includes('mint') && /mint/.test(activeText(file.content))) && !files.some(file => file.path === minted)) files.push({ path: minted, content: mintedPackage });
  return { files, code };
}

// BusyTeX derives output names by replacing the first literal ".tex" in the basename, and the shell and TeX read some
// characters in a different way.
const PLAIN_NAME = /^[\p{L}\p{N}_](?:[\p{L}\p{M}\p{N}_.,+=()-]| (?! ))*(?<! )\.tex$/u;

export async function projectBuild(project) {
  validateProject(project);
  if (!project.rootPath) throw new Error('Select a TeX root before compiling.');
  let mainPath = project.rootPath;
  const directory = mainPath.slice(0, mainPath.lastIndexOf('/') + 1);
  const name = mainPath.slice(directory.length);
  const tex = prepareTex(project);
  const images = await prepareImages(tex.files);
  const files = images.files;
  const at = files.findIndex(file => file.path === mainPath);
  // This shares the first line of the root, so the line numbers in the compiler log stay right.
  const root = { path: mainPath, content: images.code + tex.code + files[at].content };
  if (!PLAIN_NAME.test(name) || name.indexOf('.tex') !== name.length - 4) {
    let stem = 'texure-root';
    while (files.some(file => file.path === directory + stem + '.tex' || file.path.startsWith(directory + stem + '.tex/'))) stem += '_';
    mainPath = directory + stem + '.tex';
    files.push({ ...root, path: mainPath });
  } else if (root.content !== files[at].content) files[at] = root;
  return { files, mainPath };
}
