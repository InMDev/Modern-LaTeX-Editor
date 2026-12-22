// @vitest-environment node
import { describe, expect, it } from 'vitest';
import fc from 'fast-check';
import { addFiles, createProject, deleteFile, importFolder, moveFile, readProjectFile, searchProject, validatePath,
  validateProject } from '../../src/features/projects/project';
import { projectBuild } from '../../src/features/projects/projectBuild';
import { projectZip } from '../../src/features/projects/projectZip';

const file = (path, content = path) => ({ path, content });
const empty = () => createProject('Thesis', []);
const bytes = text => new TextEncoder().encode(text);
const upload = (name, data, webkitRelativePath = '') => ({ name, webkitRelativePath, arrayBuffer: async () => data.buffer });

describe('project tree invariants', () => {
  it('exhausts one- and two-component paths including empty, traversal, absolute and literal punctuation', () => {
    const parts = ['', '.', '..', 'leaf', 'Ω', 'a..b', 'A:', '\\', '\0', '__proto__', '𝜋', '\uD800'];
    const valid = ['leaf', 'Ω', 'a..b', '__proto__', '𝜋'];
    for (const first of parts) for (const path of [first, ...parts.map(last => first + '/' + last)]) {
      if (path.split('/').every(part => valid.includes(part))) expect(validatePath(path)).toBe(path);
      else expect(() => validatePath(path)).toThrow();
    }
  });

  it('exhausts selection, deletion and renaming across a small mixed source and asset tree', () => {
    const entries = [file('doc/main.tex'), file('appendix.tex'), file('assets/pic.png', new Uint8Array([0, 255]))];
    let checks = 0;
    for (const rootPath of entries.slice(0, 2).map(f => f.path)) for (const active of entries) {
      const p = createProject('Paper', entries, rootPath, active.path);
      for (const target of entries) {
        const removed = deleteFile(p, target.path);
        expect(removed.files).toEqual(entries.filter(f => f !== target));
        expect(removed.rootPath).toBe(target.path === rootPath ? entries.find(f => f !== target && f.path.endsWith('.tex')).path : rootPath);
        expect(removed.activePath).toBe(target === active ? removed.rootPath : active.path);
        for (const extension of ['.tex', '.png']) {
          const path = 'moved/nested/file' + extension;
          const moved = moveFile(p, target.path, path);
          expect(moved.files.find(f => f.path === path).content).toBe(target.content);
          expect(moved.activePath).toBe(target === active ? path : active.path);
          if (target.path !== rootPath) expect(moved.rootPath).toBe(rootPath);
          else expect(moved.rootPath).toBe(extension === '.tex' ? path : entries.find(f => f !== target && f.path.endsWith('.tex')).path);
          checks++;
        }
        expect(() => moveFile(p, target.path, entries.find(f => f !== target).path)).toThrow();
      }
    }
    expect(checks).toBe(36);
  });

  it('checks insertion, move, delete and rejection against a seeded independent file map', () => {
    const paths = fc.constantFrom('main.tex', 'a', 'a/b', 'b.tex', 'a/b.tex', 'x/y/z.txt', '__proto__/x');
    let steps = 0;
    fc.assert(fc.property(fc.array(fc.tuple(fc.constantFrom('add', 'move', 'delete'), paths, paths, fc.string()), { minLength: 15, maxLength: 60 }), actions => {
      let project = empty();
      let model = new Map();
      for (const [op, from, to, content] of actions) {
        steps++;
        const expected = new Map(model);
        let valid = true;
        if (op === 'add') {
          valid = !model.has(from);
          expected.set(from, content);
        } else if (op === 'move') {
          valid = model.has(from) && (from === to || !model.has(to));
          if (valid) { expected.delete(from); expected.set(to, model.get(from)); }
        } else expected.delete(from);
        const keys = [...expected.keys()];
        valid &&= !keys.some(a => keys.some(b => b.startsWith(a + '/')));
        const mutate = () => op === 'add' ? addFiles(project, [file(from, content)]) :
          op === 'move' ? moveFile(project, from, to) : deleteFile(project, from);
        if (!valid) { expect(mutate).toThrow(); continue; }
        project = mutate();
        model = expected;
        expect(new Map(project.files.map(f => [f.path, f.content]))).toEqual(model);
        expect(validateProject(project)).toBe(project);
        expect(project.activePath === null ? model.size === 0 : model.has(project.activePath)).toBe(true);
      }
    }), { seed: 12122026, numRuns: 150 });
    expect(steps).toBeGreaterThanOrEqual(2250);
  });

  it('chooses a document as root, keeps empty states and rejects malformed saved records', () => {
    const files = [file('a.part.tex'), file('doc.tex', '\\documentclass{article}'), file('notes')];
    expect(createProject('Book', files).rootPath).toBe('doc.tex');
    expect(createProject('Book', [...files, file('main.tex')]).rootPath).toBe('main.tex');
    expect(createProject('Book', [file('notes')])).toMatchObject({ rootPath: null, activePath: 'notes' });
    for (const bad of [null, {}, { ...empty(), name: '../x' }, { ...empty(), activePath: 'no' },
      { ...empty(), files: [file('x', 42)] }, { ...empty(), rootPath: 'lost.tex' }]) {
      expect(() => validateProject(bad)).toThrow();
    }
    const p = addFiles(empty(), [files[0]]);
    expect(addFiles(p, [])).toBe(p);
    expect(moveFile(p, 'a.part.tex', 'a.part.tex')).toBe(p);
    expect(deleteFile(p, 'a.part.tex')).toEqual(empty());
  });
});

describe('project bytes, search and compiler boundary', () => {
  it('preserves BOM, line endings, opaque binary and invalid UTF-8 on import', async () => {
    const folders = [
      upload('first.tex', bytes('\ufeffHello\r\n'), 'Thesis/text/first.tex'),
      upload('图.png', new Uint8Array([255, 0]), 'Thesis/assets/图.png'),
      upload('legacy.tex', new Uint8Array([255, 65]), 'Thesis/legacy.tex'),
      upload('raw', new Uint8Array([0, 65]), 'Thesis/raw'),
    ];
    const project = await importFolder(folders);
    expect(project).toEqual(createProject('Thesis', [
      file('text/first.tex', '\ufeffHello\r\n'), file('assets/图.png', new Uint8Array([255, 0])),
      file('legacy.tex', new Uint8Array([255, 65])), file('raw', new Uint8Array([0, 65])),
    ]));
    await expect(importFolder([])).rejects.toThrow();
    await expect(importFolder([...folders, upload('q', bytes('q'), 'Other/q')])).rejects.toThrow();
    expect(await readProjectFile(upload('plain', bytes('text')))).toEqual(file('plain', 'text'));
  });

  it('returns literal case-insensitive matches and exact source offsets across newline conventions', () => {
    const files = [file('a.tex', '😀\r\nFirst [X]\r[X]\nNo'), file('b.bib', 'found [x]'), file('bin', new Uint8Array([255]))];
    const matches = searchProject(files, '[x]');
    expect(matches.map(({ path, line, start, end }) => [path, line, start, end])).toEqual([
      ['a.tex', 2, 10, 13], ['a.tex', 3, 14, 17], ['b.bib', 1, 6, 9],
    ]);
    expect(searchProject(files, '[x]', 2)).toHaveLength(2);
    expect(searchProject(files, '')).toEqual([]);
    for (const literal of ['{', '}', '$', '.', '*', '+', '^', '\\', '(', '?', '|', ']']) {
      expect(searchProject([file('f', 'a' + literal + 'b')], literal)[0].start).toBe(1);
    }
  });

  it('passes relative paths and asset bytes unchanged and gives mixed-case roots a safe compiler basename', async () => {
    const png = file('art/plot.png', new Uint8Array([255, 0]));
    const p = createProject('Book', [file('nested/root.tex'), png], 'nested/root.tex', png.path);
    expect(await projectBuild(p)).toEqual({ mainPath: 'nested/root.tex', files: p.files });
    const unusual = createProject('Book', [file('nested/ROOT.TEX'), file('nested/texure-root.tex'), png]);
    const build = await projectBuild(unusual);
    expect(build.mainPath).toBe('nested/texure-root_.tex');
    expect(build.files.at(-1).content).toBe('nested/ROOT.TEX');
    expect(unusual.files).toHaveLength(3);
    await expect(projectBuild(empty())).rejects.toThrow(/root/);
    await expect(projectBuild({ ...p, files: [file('../oops.tex')] })).rejects.toThrow(/relative/);
  });

  it('emits a ZIP with UTF-8 entry names and unmodified text and assets', async () => {
    const entries = [file('doc/chapter.tex', '\ufeffHello\r\n'), file('art/图.png', new Uint8Array([0, 255, 99]))];
    const blob = projectZip(createProject('Book', entries));
    const buf = Buffer.from(await new Response(blob).arrayBuffer());
    for (const entry of entries) {
      expect(buf.includes(Buffer.from(entry.path))).toBe(true);
      expect(buf.includes(Buffer.from(entry.content))).toBe(true);
    }
    expect(buf.readUInt32LE(buf.length - 22)).toBe(0x06054b50);
    expect(buf.readUInt16LE(buf.length - 12)).toBe(2);
  });
});
