import { test, expect } from '@playwright/test';
import { execFileSync } from 'node:child_process';
import { mkdir, writeFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { blockExternalRequests } from '../../support/documentJourney';
import { dragFiles } from '../../support/dropFiles';

const SEEDS = [Number(process.env.TEXURE_FUZZ_SEED || 20261222)];
const STEPS = 300;

const source = page => page.getByRole('textbox', { name: 'LaTeX source' });
const tree = page => page.getByRole('navigation', { name: 'Project files' });
const item = (page, name) => tree(page).getByRole('button', { name, exact: true });
const sidebar = page => page.getByRole('complementary', { name: 'Project sidebar' });
const topHint = page => page.getByText('Drop .tex files or a folder here');
const saved = page => expect(page.getByRole('banner').getByRole('status')).toHaveText('Saved on this browser');
const paths = page => tree(page).locator('[data-path]').evaluateAll(all => all.map(el => el.dataset.path));
const current = page => tree(page).locator('[aria-current="page"]').evaluateAll(all => all.map(el => el.dataset.path));
const focused = page => page.evaluate(() => document.activeElement === document.body ? 'nothing' : document.activeElement.getAttribute('aria-label'));
const upload = (page, files) => page.getByLabel('Import project files').setInputFiles(Object.entries(files)
  .map(([name, content]) => ({ name, mimeType: 'application/octet-stream', buffer: Buffer.from(content) })));
async function newFile(page, name) {
  await page.getByRole('button', { name: 'New file', exact: true }).click();
  await page.getByLabel('New file name').fill(name);
  await page.keyboard.press('Enter');
  await expect(page.getByLabel('New file name')).toHaveCount(0);
}

function randomFrom(seed) {
  const next = () => {
    seed = seed + 0x6d2b79f5 | 0;
    let t = Math.imul(seed ^ seed >>> 15, 1 | seed);
    t = t + Math.imul(t ^ t >>> 7, 61 | t) ^ t;
    return ((t ^ t >>> 14) >>> 0) / 4294967296;
  };
  const below = n => Math.floor(next() * n);
  return { below, pick: list => list[below(list.length)], chance: part => next() < part };
}

// The project as a person would keep track of it: what is in each path, which file is the root and which one is open.
const parent = path => path.split('/').slice(0, -1).join('/');
const base = path => path.split('/').at(-1);
const under = (folder, path) => (folder ? folder + '/' : '') + path;
const inside = (folder, path) => path.startsWith(folder + '/');
const isTex = (path, content) => typeof content === 'string' && /\.tex$/i.test(path);
const foldersOf = files => [...new Set([...files.keys()].flatMap(path => path.split('/').slice(0, -1).map((_, i, parts) => parts.slice(0, i + 1).join('/'))))];
const usable = path => path.split('/').every(part => part && !['.', '..'].includes(part) && !/[\\:]/.test(part));
function typedPath(typed, folder, ending) {
  const path = typed.startsWith('/') ? typed.slice(1) : under(folder, typed);
  return base(path) && !base(path).includes('.') ? path + ending : path;
}
// The files after `from` becomes `to`, or null when something is in the way.
function moved(files, from, to) {
  const isFolder = !files.has(from);
  if (!usable(to) || (isFolder && inside(from, to))) return null;
  const goes = path => path === from || inside(from, path);
  const next = new Map([...files].filter(([path]) => !goes(path)));
  for (const [path, content] of files) {
    if (!goes(path)) continue;
    if (next.has(to + path.slice(from.length))) return null;
    next.set(to + path.slice(from.length), content);
  }
  return foldersOf(next).some(folder => next.has(folder)) ? null : next;
}

async function run(page, seed, info, log) {
  const random = randomFrom(seed);
  const { below, pick, chance } = random;
  const model = { name: 'Untitled project', files: new Map(), root: null, active: null };
  const done = {};
  const dialogs = [];
  const errors = [];
  let answer = null;
  page.on('pageerror', error => errors.push(error.message));
  page.on('dialog', dialog => {
    dialogs.push(dialog.message());
    return answer ? dialog.accept() : dialog.dismiss();
  });
  const words = () => Array.from({ length: 1 + below(3) }, () => pick(['alpha', 'beta', 'gamma', 'delta'])).join(' ');
  const newText = () => pick(['', words() + '\n', '\\section{' + words() + '}\n' + words() + '\n', '% ' + words() + '\r\n' + words()]);
  const newBytes = () => Buffer.from([0, 255, below(256), ...Array(below(5)).fill(7)]);
  const fileName = () => pick(['main.tex', 'intro.tex', 'Intro.tex', 'refs.bib', 'notes.txt', 'v1.2', '日本.tex', "it's 100%.tex", '__proto__', 'a', 'pic.png', 'data.bin']);
  const folderName = () => pick(['a', 'chapters', 'b c', 'Ω']);
  const newContent = name => /\.(png|bin)$/.test(name) || (name === 'notes.txt' && chance(0.3)) ? newBytes() : newText();
  const anyPath = () => pick([...model.files.keys(), ...foldersOf(model.files)]);

  // A root that is gone is replaced by another TeX file, and an open file that is gone by another file. Which one is up to the editor.
  async function settle() {
    const { files } = model;
    const tex = [...files].filter(([path, content]) => isTex(path, content)).map(([path]) => path);
    await expect.poll(async () => (await paths(page)).sort()).toEqual([...files.keys(), ...foldersOf(files)].sort());
    const root = page.getByLabel('Root TeX file');
    if (!tex.includes(model.root)) {
      model.root = tex.length ? await root.inputValue() : null;
      if (tex.length) expect(tex).toContain(model.root);
    }
    await expect(root).toHaveValue(model.root ?? '');
    if (tex.length) expect((await root.locator('option').allTextContents()).sort()).toEqual(tex.sort());
    if (!files.has(model.active)) {
      model.active = (await current(page))[0] ?? null;
      expect(files.size ? files.has(model.active) : model.active === null).toBe(true);
    }
    await expect.poll(() => current(page)).toEqual(files.size ? [model.active] : []);
    if (files.size) {
      const content = files.get(model.active);
      await expect(page.getByRole('banner').getByRole('heading', { level: 2 })).toHaveText(model.active);
      if (typeof content === 'string') await expect(source(page)).toHaveValue(content.replace(/\r\n/g, '\n'));
      else await expect(page.getByText(model.active + ' · ' + content.length + ' bytes')).toBeVisible();
    } else await expect(page.getByRole('button', { name: 'Create a file' })).toBeVisible();
    await expect(page.getByRole('banner').getByRole('heading', { level: 1 })).toHaveText(model.name);
    expect(errors).toEqual([]);
  }
  // Does something that asks a question if `question` is given, and answers it.
  async function asked(question, yes, action) {
    dialogs.length = 0;
    answer = yes;
    await action();
    // The files of a question can be in any order.
    const parts = text => text.split(/, |already has |\. /).sort();
    await expect.poll(() => dialogs.map(parts)).toEqual(question ? [parts(question)] : []);
  }
  async function nameIt(field, typed, how, valid) {
    await expect(field).toBeFocused();
    await field.fill(typed);
    if (how === 'escape') await page.keyboard.press('Escape');
    else if (how === 'leave') await page.getByRole('searchbox', { name: 'Search project' }).click();
    else {
      await page.keyboard.press('Enter');
      if (!valid) {
        await expect(sidebar(page).getByRole('alert')).toBeVisible();
        await expect(field).toBeFocused();
        await page.keyboard.press('Escape');
      }
      if (valid) await expect.poll(() => focused(page)).not.toBe('nothing');
    }
    await expect(field).toHaveCount(0);
  }
  function add(entries) {
    for (const [path] of entries) model.files.delete(path);
    for (const [path, content] of entries) model.files.set(path, content);
    model.active = (entries.find(([path, content]) => isTex(path, content)) ?? entries[0])[0];
  }
  // Files that come in with `bring`. They can take the place of others after a question.
  async function importing(entries, bring) {
    const taken = [...model.files.keys()].filter(path => entries.some(([other]) => other === path));
    const next = new Map([...model.files, ...entries]);
    const blocked = foldersOf(next).some(folder => next.has(folder)) || entries.some(([path, content]) => path === model.root && !isTex(path, content));
    const yes = chance(0.75);
    const question = taken.length ? 'The project already has ' + (taken.length > 5 ? taken.length + ' of these files' : taken.join(', ')) +
      '. Replace ' + (taken.length === 1 ? 'it' : 'them') + '?' : null;
    log('import', entries.map(([path, content]) => path + (typeof content === 'string' ? '' : ' (bytes)')), question && yes, blocked && 'blocked');
    await asked(question, yes, bring);
    if (blocked && (!question || yes)) await expect(page.getByRole('alert')).toBeVisible();
    else if (!question || yes) {
      add(entries);
      return true;
    }
  }

  const operations = {
    async create() {
      const folder = chance(0.5) && foldersOf(model.files).length ? pick(foldersOf(model.files)) : '';
      const typed = pick([fileName(), 'intro', 'new', folderName() + '/' + fileName(), folderName() + '/' + folderName() + '/deep', '/' + fileName(), '../up', 'a//b', 'a\\b', 'C:x', 'a/']);
      const how = pick(['enter', 'enter', 'enter', 'leave', 'escape']);
      const path = typedPath(typed, folder, '.tex');
      const next = new Map(model.files).set(path, '');
      const valid = usable(path) && !model.files.has(path) && !foldersOf(next).some(other => next.has(other));
      log('create', { folder, typed, how, valid });
      if (folder) {
        await item(page, folder).hover();
        await item(page, 'New file in ' + folder).click();
      } else await page.getByRole('button', { name: 'New file', exact: true }).click();
      await nameIt(page.getByLabel('New file name'), typed, how, valid);
      if (valid && how !== 'escape') add([[path, '']]);
    },
    async rename() {
      const from = anyPath();
      const isFolder = !model.files.has(from);
      const ending = isFolder ? '' : /\.[^.]+$/.exec(base(from))?.[0] ?? '';
      const typed = pick([fileName(), folderName(), 'renamed', 'renamed' + below(9), folderName() + '/' + base(from), '/' + base(from), '/' + folderName() + '/x', base(from), base(anyPath()), '/' + anyPath(), '..', 'x//y', 'q\\']);
      const how = pick(['enter', 'enter', 'enter', 'leave', 'escape']);
      const to = typedPath(typed, parent(from), ending);
      const next = to === from ? model.files : moved(model.files, from, to);
      const start = pick(isFolder ? ['key', 'pencil'] : ['key', 'pencil', 'double']);
      log('rename', { from, typed, how, start, valid: Boolean(next) });
      if (start === 'key') { await item(page, from).focus(); await page.keyboard.press('F2'); }
      if (start === 'pencil') { await item(page, from).hover(); await item(page, 'Rename ' + from).click(); }
      if (start === 'double') {
        await item(page, from).dblclick();
        model.active = from;
      }
      await nameIt(page.getByLabel('New name for ' + from, { exact: true }), typed, how, Boolean(next));
      if (how !== 'escape' && next) follow(from, to, next);
    },
    async drag() {
      const from = anyPath();
      const folder = pick(['', ...foldersOf(model.files)]);
      const to = under(folder, base(from));
      // A folder that is dropped on itself stays where it is, like a file that is dropped in its own folder.
      const still = to === from || folder === from;
      const next = still ? model.files : moved(model.files, from, to);
      log('drag', { from, folder, valid: Boolean(next) });
      // The buttons that appear under the pointer cover the middle of a short name. On itself, the drag still has to move.
      await item(page, from).dragTo(folder ? item(page, folder) : topHint(page), { sourcePosition: { x: 6, y: 6 }, targetPosition: { x: 20, y: 16 } });
      if (next) follow(from, to, next);
      else await expect(page.getByRole('alert')).toBeVisible();
    },
    async remove() {
      const path = anyPath();
      const count = [...model.files.keys()].filter(other => inside(path, other)).length;
      const yes = chance(0.6);
      const question = 'Delete ' + path + (count ? ' and the ' + (count === 1 ? 'file' : count + ' files') + ' in it' : '') + ' from the project?';
      const start = pick(['key', 'bin']);
      log('delete', { path, start, yes });
      await asked(question, yes, async () => {
        if (start === 'key') { await item(page, path).focus(); await page.keyboard.press('Delete'); }
        else { await item(page, path).hover(); await item(page, 'Delete ' + path).click(); }
      });
      if (yes) for (const other of [...model.files.keys()]) if (other === path || inside(path, other)) model.files.delete(other);
    },
    async upload() {
      const names = new Set(Array.from({ length: 1 + below(3) }, () => chance(0.4) && model.files.size ? base(pick([...model.files.keys()])) : fileName()));
      const files = [...names].map(name => [name, newContent(name)]);
      await importing(files, () => upload(page, Object.fromEntries(files)));
    },
    async drop() {
      const dir = info.outputPath('drop-' + seed + '-' + log.steps());
      const top = pick(['', folderName()]);
      const folder = pick(['', ...foldersOf(model.files)]);
      const names = [...new Set(Array.from({ length: 1 + below(3) }, () => under(top, chance(0.3) && top ? 'sub/' + fileName() : fileName())))];
      // The disk that holds these files for a moment can take Intro.tex and intro.tex for one file.
      const onDisk = names.map(name => name.toLowerCase());
      if (new Set(onDisk).size < names.length || onDisk.some(name => onDisk.some(other => inside(name, other)))) return;
      const files = names.map(name => [name, newContent(name)]);
      for (const [name, content] of [...files, ...(top ? [[top + '/.DS_Store', 'x']] : [])]) {
        await mkdir(dirname(join(dir, name)), { recursive: true });
        await writeFile(join(dir, name), content);
      }
      const target = folder ? item(page, folder) : topHint(page);
      await target.scrollIntoViewIfNeeded();
      const entries = files.map(([name, content]) => [under(folder, name), content]);
      const came = await importing(entries, () => dragFiles(page, (top ? [top] : names).map(name => join(dir, name)), target));
      if (!came) return;
      // The order of a folder on disk decides which of its files opens.
      const tex = entries.filter(([path, content]) => isTex(path, content));
      const candidates = (tex.length ? tex : entries).map(([path]) => path);
      await expect.poll(async () => candidates.includes((await current(page))[0])).toBe(true);
      [model.active] = await current(page);
    },
    async type() {
      const content = model.files.get(model.active);
      if (typeof content !== 'string') return;
      const text = ' ' + words();
      log('type', { into: model.active, text });
      await source(page).click();
      await page.keyboard.press('ControlOrMeta+End');
      await page.keyboard.type(text);
      model.files.set(model.active, content + text);
    },
    async open() {
      model.active = pick([...model.files.keys()]);
      log('open', model.active);
      if (chance(0.5)) await item(page, model.active).click();
      else { await item(page, model.active).focus(); await page.keyboard.press('Enter'); }
    },
    async root() {
      const tex = [...model.files].filter(([path, content]) => isTex(path, content)).map(([path]) => path);
      if (!tex.length) return;
      model.root = pick(tex);
      log('root', model.root);
      await page.getByLabel('Root TeX file').selectOption(model.root);
    },
    async fold() {
      const folder = foldersOf(model.files)[0];
      if (!folder) return;
      log('fold', folder);
      await item(page, folder).click();
      await expect(item(page, folder)).toHaveAttribute('aria-expanded', 'false');
      expect((await paths(page)).filter(path => inside(folder, path))).toEqual([]);
      await item(page, folder).click();
    },
    async project() {
      const name = pick(['Thesis', 'My paper 2', '論文', 'a/b', '', ' ']);
      log('project', name);
      await page.getByRole('button', { name: 'Rename project' }).click();
      await page.getByLabel('Project name').fill(name);
      await page.keyboard.press('Enter');
      if (name.trim() && !name.includes('/')) model.name = name;
      else {
        await expect(page.getByRole('banner').getByRole('alert')).toBeVisible();
        await page.keyboard.press('Escape');
      }
      await expect(page.getByRole('button', { name: 'Rename project' })).toBeFocused();
    },
    async reload() {
      log('reload');
      await saved(page);
      await asked(null, false, () => page.reload());
    },
  };
  function follow(from, to, next) {
    const goes = path => path === from || inside(from, path) ? to + path.slice(from.length) : path;
    model.files = next;
    if (model.root) model.root = goes(model.root);
    if (model.active) model.active = goes(model.active);
  }
  const weights = { create: 5, rename: 6, drag: 5, remove: 3, upload: 4, drop: 3, type: 4, open: 4, root: 1, fold: 1, project: 1, reload: 1 };
  const bag = Object.entries(weights).flatMap(([name, count]) => Array(count).fill(name));

  // TeX files take the place of the sample.
  const first = [['main.tex', '\\documentclass{article}\n\\begin{document}\nHello\n\\end{document}\n'], ['intro.tex', 'Intro\n'], ['refs.bib', '@misc{a}\n']];
  await upload(page, Object.fromEntries(first));
  model.root = 'main.tex';
  add(first);
  await settle();
  for (let step = 0; step < STEPS; step++) {
    let name = model.files.size > 12 ? 'remove' : pick(bag);
    if (!model.files.size && ['rename', 'drag', 'remove', 'open'].includes(name)) name = 'create';
    await operations[name]();
    done[name] = (done[name] ?? 0) + 1;
    await settle();
  }

  await saved(page);
  await page.reload();
  await settle();
  if (!model.files.size) await operations.upload();
  for (const path of [...model.files.keys()]) {
    model.active = path;
    await item(page, path).click();
    await settle();
  }
  const download = page.waitForEvent('download');
  await page.getByRole('button', { name: 'File menu' }).click();
  await page.getByRole('menuitem', { name: /^Export project/ }).click();
  const archive = info.outputPath('project-' + seed + '.zip');
  const zip = await download;
  expect(zip.suggestedFilename()).toBe(model.name + '.zip');
  await zip.saveAs(archive);
  const read = 'import base64,json,sys,zipfile; z=zipfile.ZipFile(sys.argv[1]); print(json.dumps([[n,base64.b64encode(z.read(n)).decode()] for n in z.namelist()]))';
  const entries = JSON.parse(execFileSync('python3', ['-I', '-c', read, archive], { encoding: 'utf8' }));
  const byPath = list => list.sort(([a], [b]) => a < b ? -1 : 1);
  expect(byPath(entries)).toEqual(byPath([...model.files].map(([path, content]) => [path, Buffer.from(content).toString('base64')])));
  return done;
}

test.beforeEach(async ({ page, context, baseURL }) => {
  await blockExternalRequests(page, context, baseURL, new URL(baseURL).pathname);
  await page.goto(baseURL);
  await expect(source(page)).toBeVisible();
});

for (const seed of SEEDS) test('the sidebar agrees with a list of files kept beside it, seed ' + seed, async ({ page }, info) => {
  info.setTimeout(180_000);
  const lines = [];
  const log = (...parts) => lines.push(lines.length + ' ' + parts.filter(Boolean).map(part => typeof part === 'string' ? part : JSON.stringify(part)).join(' '));
  log.steps = () => lines.length;
  let done;
  try { done = await run(page, seed, info, log); } catch (error) {
    throw new Error('Seed ' + seed + ' failed after\n' + lines.slice(-12).join('\n') + '\n' + error.message, { cause: error });
  }
  console.log('Seed ' + seed + ': ' + JSON.stringify(done));
  expect(Object.values(done).reduce((sum, count) => sum + count, 0)).toBe(STEPS);
  for (const name of ['create', 'rename', 'drag', 'remove', 'upload', 'drop', 'type', 'open', 'reload']) expect(done[name], name).toBeGreaterThan(0);
});

test('the keyboard always has a place in the list after a name, a cancelled name and a deleted file', async ({ page }) => {
  page.on('dialog', dialog => dialog.accept());
  for (const name of ['part/one', 'part/two', 'three', 'four']) await newFile(page, name);
  const place = what => expect.configure({ soft: true }).poll(() => focused(page), { message: what, timeout: 1000 }).not.toBe('nothing');

  await page.getByRole('button', { name: 'New file', exact: true }).focus();
  await page.keyboard.press('Enter');
  await expect(page.getByLabel('New file name')).toBeFocused();
  await page.keyboard.press('Escape');
  await expect(page.getByLabel('New file name')).toHaveCount(0);
  await place('after Escape in the name of a new file');

  await item(page, 'part').focus();
  await page.keyboard.press('Tab');
  await expect(item(page, 'New file in part')).toBeFocused();
  await page.keyboard.press('Enter');
  await expect(page.getByLabel('New file name')).toBeFocused();
  await page.keyboard.press('Escape');
  await expect(page.getByLabel('New file name')).toHaveCount(0);
  await place('after Escape in the name of a new file in a folder');

  for (const path of ['four.tex', 'part/one.tex']) {
    await item(page, path).focus();
    await page.keyboard.press('Delete');
    await expect(item(page, path)).toHaveCount(0);
    await place('after deleting ' + path);
  }

  await item(page, 'part').click();
  await item(page, 'three.tex').focus();
  await page.keyboard.press('F2');
  await page.getByLabel('New name for three.tex').fill('part/three');
  await page.keyboard.press('Enter');
  await expect(page.getByLabel('New name for three.tex')).toHaveCount(0);
  await place('after moving a file into a closed folder');
});

test('one click opens a file while a name is being typed above it', async ({ page }) => {
  for (const name of ['a', 'b', 'c', 'd']) await newFile(page, name);
  await page.getByRole('button', { name: 'New file', exact: true }).click();
  await expect(page.getByLabel('New file name')).toBeFocused();
  await item(page, 'b.tex').click();
  await expect(page.getByLabel('New file name')).toHaveCount(0);
  await expect(item(page, 'b.tex')).toHaveAttribute('aria-current', 'page');
});

test('a double click renames the file under the pointer while a message is showing', async ({ page }) => {
  for (const name of ['a', 'part/a', 'b', 'c', 'd']) await newFile(page, name);
  await item(page, 'a.tex').dragTo(item(page, 'part'));
  await expect(page.getByRole('alert')).toHaveText('File already exists: part/a.tex');
  await item(page, 'b.tex').dblclick();
  await expect(tree(page).getByRole('textbox')).toHaveAccessibleName('New name for b.tex');
});

test('a text file takes the place of an open file that was not UTF-8', async ({ page }) => {
  page.on('dialog', dialog => dialog.accept());
  for (const name of ['chapter.tex', 'notes.txt']) {
    await upload(page, { [name]: Buffer.from('caf\xe9', 'latin1') });
    await expect(page.getByText(name + ' · 4 bytes')).toBeVisible();
    await upload(page, { [name]: 'café\n' });
    await expect(source(page)).toHaveValue('café\n');
    await source(page).click();
    await page.keyboard.press('ControlOrMeta+End');
    await page.keyboard.type('more');
    await expect(source(page)).toHaveValue('café\nmore');
    await page.keyboard.press('ControlOrMeta+z');
    await expect(source(page)).toHaveValue('café\n');
  }
});

test('a folder of a Mac with an icon of its own opens', async ({ page }, info) => {
  const dir = info.outputPath('Thesis');
  await mkdir(dir, { recursive: true });
  // Finder keeps the icon of a folder in a file with a carriage return in its name.
  for (const [name, content] of [['main.tex', 'Hello\n'], ['Icon\r', '']]) await writeFile(join(dir, name), content);
  await dragFiles(page, [dir], sidebar(page));
  await expect(page.getByRole('heading', { name: 'Thesis' })).toBeVisible();
  await expect.poll(() => paths(page)).toEqual(['main.tex']);
});

test('a hidden file can lose its dot', async ({ page }) => {
  await upload(page, { '.latexmkrc': '$pdf_mode = 1;\n' });
  await item(page, '.latexmkrc').focus();
  await page.keyboard.press('F2');
  await page.getByLabel('New name for .latexmkrc').fill('latexmkrc');
  await page.keyboard.press('Enter');
  await expect(item(page, 'latexmkrc')).toBeVisible();
});
