// @vitest-environment node
import { describe, expect, it } from 'vitest';
import fc from 'fast-check';
import { execFileSync } from 'node:child_process';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { addFiles, createProject, deleteFile, isClutter, moveFile, namedPath, validatePath, validateProject } from '../../src/features/projects/project';
import { droppedFiles } from '../../src/features/projects/useFileDrop';
import { projectZip } from '../../src/features/projects/projectZip';

const seed = 20261222;
const clutter = ['.DS_Store', '.git', '.svn', '__MACOSX', 'Thumbs.db'];
const bad = ['', '.', '..', 'a\\b', 'C:', 'line\nbreak', '\ud800'];
const word = fc.constantFrom('a', 'b', 'Intro', 'intro', 'a b', 'Ω', '日本', '😀', '__proto__', 'constructor', "it's", '%20', '#1');
const name = fc.oneof(word, fc.tuple(word, fc.constantFrom('.tex', '.TEX', '.bib', '.png', '.tar.gz')).map(parts => parts.join('')));
const folders = fc.array(word, { maxLength: 3 });
const join1 = parts => parts.join('/');

// A tree of Maps, as on a disk: a folder is a Map and anything else is a file.
const isFolder = node => node instanceof Map;
function put(tree, parts, node) {
  let at = tree;
  for (const part of parts.slice(0, -1)) {
    if (!at.has(part)) at.set(part, new Map());
    at = at.get(part);
    if (!isFolder(at)) return false;
  }
  const last = parts.at(-1);
  if (!at.has(last)) return Boolean(at.set(last, node));
  return isFolder(at.get(last)) && isFolder(node) && [...node].every(([child, value]) => put(at.get(last), [child], value));
}
function take(tree, [first, ...rest]) {
  const child = tree.get(first);
  if (child === undefined || (rest.length && !isFolder(child))) return undefined;
  const taken = rest.length ? take(child, rest) : child;
  if (taken !== undefined && (!rest.length || !child.size)) tree.delete(first);
  return taken;
}
const flat = (node, path = '') => isFolder(node) ? [...node].flatMap(([part, child]) => flat(child, path + '/' + part)) : [[path.slice(1), node]];
const copy = node => isFolder(node) ? new Map([...node].map(([part, child]) => [part, copy(child)])) : node;
const listed = entries => entries.map(([path, content]) => [path, content]).sort(([a], [b]) => a < b ? -1 : 1);
const contents = project => listed(project.files.map(file => [file.path, file.content]));

// Each file has a content of its own, so a file can be recognized after it moved.
const sampleTree = fc.array(fc.tuple(folders, name, fc.boolean()), { minLength: 1, maxLength: 12 }).map(entries => {
  const tree = new Map();
  entries.forEach(([parents, last, binary], i) => put(tree, [...parents, last], binary ? new Uint8Array([i, 0, 255]) : 'file ' + i));
  return tree;
});
const freeze = project => {
  project.files.forEach(Object.freeze);
  Object.freeze(project.files);
  return Object.freeze(project);
};
const isTex = ([path, content]) => typeof content === 'string' && path.toLowerCase().endsWith('.tex');
const pick = (list, n) => list[n % list.length];
function projectOf(tree, n) {
  const files = flat(tree);
  const tex = files.filter(isTex);
  return freeze(createProject('Book', files.map(([path, content]) => ({ path, content })), tex.length ? pick(tex, n)[0] : null, pick(files, n + 1)[0]));
}
const at = (project, path) => project.files.find(file => file.path === path)?.content;
// Every file and every folder of a tree.
const places = tree => [...new Set(flat(tree).flatMap(([path]) => path.split('/').map((_, i, parts) => join1(parts.slice(0, i + 1)))))];

function sameTree(project, tree, before) {
  expect(contents(project)).toEqual(listed(flat(tree)));
  expect(validateProject(project)).toBe(project);
  // The root and the open file are the same files as before, wherever they are now.
  const files = flat(tree);
  const root = files.find(([, content]) => content === at(before, before.rootPath));
  if (root && isTex(root)) expect(project.rootPath).toBe(root[0]);
  const open = files.find(([, content]) => content === at(before, before.activePath));
  if (open) expect(project.activePath).toBe(open[0]);
}

describe('project files against a tree of folders', () => {
  it('puts a typed name in its folder, or at the top after a slash, and completes only a name without an ending', () => {
    const space = fc.constantFrom('', ' ', '  ', '\t');
    const typed = fc.record({ folder: folders, top: fc.boolean(), parents: folders, last: name, ending: fc.constantFrom('.tex', '.bib', ''), left: space, right: space });
    fc.assert(fc.property(typed, ({ folder, top, parents, last, ending, left, right }) => {
      const path = namedPath(left + (top ? '/' : '') + join1([...parents, last]) + right, join1(folder), ending);
      const parts = [...(top ? [] : folder), ...parents, last];
      expect(path.split('/').slice(0, -1)).toEqual(parts.slice(0, -1));
      expect(path.split('/').at(-1)).toBe(/\./.test(last) ? last : last + ending);
      expect(validatePath(path)).toBe(path);
      expect(namedPath('/' + path, 'elsewhere', ending)).toBe(path);
    }), { seed, numRuns: 1000 });
    fc.assert(fc.property(folders, fc.array(name, { maxLength: 2 }), fc.constantFrom(...bad.slice(1)), fc.array(name, { minLength: 1, maxLength: 2 }), (folder, start, part, end) => {
      expect(() => validatePath(namedPath(join1([...start, part, ...end]), join1(folder), '.tex'))).toThrow(/cannot be used/);
      expect(() => validatePath(namedPath(join1([...start, ...end, '']), join1(folder), '.tex'))).toThrow(/cannot be used/);
    }), { seed, numRuns: 500 });
  });

  it('moves files and folders as a disk does, or changes nothing', () => {
    let moved = 0, folder = 0, refused = 0;
    const target = fc.tuple(fc.array(name, { minLength: 1, maxLength: 3 }), fc.nat(), fc.constantFrom('new', 'into', 'onto', 'inside'));
    fc.assert(fc.property(sampleTree, fc.nat(), target, (tree, n, [fresh, m, kind]) => {
      const before = projectOf(tree, n);
      const from = pick(places(tree), n);
      const other = pick(places(tree), m);
      const to = { new: join1(fresh), into: other + '/' + from.split('/').at(-1), onto: other, inside: from + '/' + join1(fresh) }[kind];
      const was = contents(before);
      const next = copy(tree);
      const node = take(next, from.split('/'));
      const valid = to === from || (!(isFolder(node) && to.startsWith(from + '/')) && put(next, to.split('/'), node));
      if (!valid) {
        expect(() => moveFile(before, from, to)).toThrow();
        refused++;
      } else {
        const project = moveFile(before, from, to);
        sameTree(project, to === from ? tree : next, before);
        if (to === from) expect(project).toBe(before);
        moved++;
        if (isFolder(node)) folder++;
      }
      expect(contents(before)).toEqual(was);
      expect(() => moveFile(before, from + '-gone', 'x')).toThrow(/no longer exists/);
      expect(() => moveFile(before, from, pick(bad, m))).toThrow();
    }), { seed, numRuns: 3000 });
    expect(Math.min(moved, folder, refused)).toBeGreaterThan(400);
  });

  it('deletes a file or a folder with everything in it and nothing else', () => {
    let folder = 0;
    fc.assert(fc.property(sampleTree, fc.nat(), (tree, n) => {
      const before = projectOf(tree, n);
      const path = pick(places(tree), n);
      const next = copy(tree);
      if (isFolder(take(next, path.split('/')))) folder++;
      const project = deleteFile(before, path);
      sameTree(project, next, before);
      if (!next.size) expect(project).toMatchObject({ rootPath: null, activePath: null });
      // A name that only starts the same is another file.
      expect(contents(deleteFile(before, path + '-gone'))).toEqual(contents(before));
    }), { seed, numRuns: 2000 });
    expect(folder).toBeGreaterThan(300);
  });

  it('adds files beside the present ones, opens the first TeX file of them and refuses a taken place', () => {
    let added = 0, refused = 0;
    fc.assert(fc.property(sampleTree, sampleTree, fc.nat(), (tree, more, n) => {
      const before = projectOf(tree, n);
      const files = flat(more).map(([path, content]) => ({ path, content: typeof content === 'string' ? 'new ' + content : content }));
      const next = copy(tree);
      if (!files.every(file => put(next, file.path.split('/'), file.content))) {
        expect(() => addFiles(before, files)).toThrow(/already/);
        return void refused++;
      }
      const project = addFiles(before, files);
      expect(contents(project)).toEqual(listed(flat(next)));
      expect(validateProject(project)).toBe(project);
      if (before.rootPath) expect(project.rootPath).toBe(before.rootPath);
      expect(project.activePath).toBe((files.find(file => isTex([file.path, file.content])) ?? files[0]).path);
      added++;
    }), { seed, numRuns: 2000 });
    expect(Math.min(added, refused)).toBeGreaterThan(300);
  });
});

describe('dropped folders', () => {
  const close = clutter.flatMap(part => [part + '2', 'x' + part, part.slice(0, -1)]).concat('.gitignore', '.github', '.latexmkrc');

  it('leaves out only the files of the system and of version control', () => {
    fc.assert(fc.property(fc.array(fc.oneof(name, fc.constantFrom(...close)), { maxLength: 4 }), fc.constantFrom(...clutter), fc.nat(4), (parts, junk, n) => {
      if (parts.length) expect(isClutter(join1(parts))).toBe(false);
      expect(isClutter(join1([...parts.slice(0, n), junk, ...parts.slice(n)]))).toBe(true);
    }), { seed, numRuns: 1000 });
  });

  it('reads every file of generated folders, however the browser splits them', async () => {
    const leaf = fc.oneof({ weight: 5, arbitrary: name }, { weight: 1, arbitrary: fc.constantFrom(...clutter) });
    const { node } = fc.letrec(tie => ({
      node: fc.oneof({ maxDepth: 4 }, fc.record({ name: leaf }), fc.record({ name: leaf, batch: fc.integer({ min: 1, max: 4 }),
        children: fc.uniqueArray(tie('node'), { maxLength: 9, selector: child => child.name }) })),
    }));
    const later = (done, value) => setImmediate(() => done(value));
    const entry = item => item.children ? { name: item.name, isFile: false, isDirectory: true, createReader() {
      const left = item.children.map(entry);
      return { readEntries: done => later(done, left.splice(0, item.batch)) };
    } } : { name: item.name, isFile: true, isDirectory: false, file: done => later(done, item) };
    const expected = (item, path = item.name) => clutter.includes(item.name) ? [] :
      item.children ? item.children.flatMap(child => expected(child, path + '/' + child.name)) : [[path, item]];
    let files = 0, split = 0;
    await fc.assert(fc.asyncProperty(fc.uniqueArray(node, { minLength: 1, maxLength: 4, selector: item => item.name }), async dropped => {
      const items = [{ kind: 'string' }, ...dropped.map(item => ({ kind: 'file', webkitGetAsEntry: () => entry(item) }))];
      const reading = droppedFiles({ items });
      items.length = 0; // As the browser does after the event.
      const result = await reading;
      const all = dropped.flatMap(item => expected(item));
      expect(result.files.map(({ path }) => path)).toEqual(all.map(([path]) => path));
      expect(result.files.every(({ file }, i) => file === all[i][1])).toBe(true);
      expect(result.folder).toBe(dropped.length === 1 && dropped[0].children ? dropped[0].name : null);
      files += all.length;
      if (dropped.some(item => item.children?.length > item.batch)) split++;
    }), { seed, numRuns: 400 });
    expect(files).toBeGreaterThan(1000);
    expect(split).toBeGreaterThan(80);
  });

  it('reports a folder that the browser cannot read', async () => {
    const broken = { name: 'Thesis', isDirectory: true, createReader: () => ({ readEntries: (_, fail) => setImmediate(() => fail(new Error('Not allowed'))) }) };
    await expect(droppedFiles({ items: [{ kind: 'file', webkitGetAsEntry: () => broken }] })).rejects.toThrow('Not allowed');
  });
});

it('exports generated projects as ZIP files that Python reads back byte for byte', async () => {
  const text = fc.string({ unit: 'grapheme', maxLength: 200 }).map(value => value + '\r\n');
  const content = fc.oneof(text, fc.constant(''), fc.uint8Array({ maxLength: 300 }));
  const project = fc.array(fc.tuple(folders, name, content), { maxLength: 12 }).map(entries => {
    const tree = new Map();
    for (const [parents, last, value] of entries) put(tree, [...parents, last], value);
    return createProject('Book', flat(tree).map(([path, value]) => ({ path, content: value })));
  });
  const projects = fc.sample(project, { seed, numRuns: 150 });
  const dir = await mkdtemp(join(tmpdir(), 'texure-zip-'));
  try {
    await Promise.all(projects.map(async (item, i) => writeFile(join(dir, i + '.zip'), Buffer.from(await projectZip(item).arrayBuffer()))));
    // `testzip` checks the sizes and checksums of all entries.
    const read = 'import base64,json,sys,zipfile\nout=[]\nfor i in range(int(sys.argv[2])):\n z=zipfile.ZipFile(sys.argv[1]+"/%d.zip"%i)\n' +
      ' assert z.testzip() is None\n out.append([[n,base64.b64encode(z.read(n)).decode()] for n in z.namelist()])\nprint(json.dumps(out))';
    const archives = JSON.parse(execFileSync('python3', ['-I', '-c', read, dir, String(projects.length)], { encoding: 'utf8', maxBuffer: 1e8 }));
    expect(archives).toEqual(projects.map(item => item.files.map(file => [file.path, Buffer.from(file.content).toString('base64')])));
    expect(archives.flat().length).toBeGreaterThan(500);
  } finally { await rm(dir, { recursive: true }); }
});
