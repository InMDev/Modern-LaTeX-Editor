import { test, expect } from '@playwright/test';
import { mkdir, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { blockExternalRequests } from '../../support/documentJourney';
import { dragFiles } from '../../support/dropFiles';

const source = page => page.getByRole('textbox', { name: 'LaTeX source' });
const visual = page => page.getByRole('textbox', { name: 'Visual editor' });
const tree = page => page.getByRole('navigation', { name: 'Project files' });
const item = (page, name) => tree(page).getByRole('button', { name, exact: true });
const sidebar = page => page.getByRole('complementary', { name: 'Project sidebar' });
const paths = page => tree(page).locator('[data-path]').evaluateAll(all => all.map(el => el.dataset.path));
const upload = (page, files) => page.getByLabel('Import project files').setInputFiles(Object.entries(files)
  .map(([name, content]) => ({ name, mimeType: 'text/plain', buffer: Buffer.from(content) })));
const undo = page => page.keyboard.press('ControlOrMeta+z');
const redo = page => page.keyboard.press('ControlOrMeta+Shift+z');
const menu = async (page, name) => {
  await page.getByRole('button', { name: 'File menu' }).click();
  await page.getByRole('menuitem', { name }).click();
};
async function newFile(page, name) {
  await page.getByRole('button', { name: 'New file', exact: true }).click();
  await page.getByLabel('New file name').fill(name);
  await page.keyboard.press('Enter');
}
async function typeAfter(page, text, typed) {
  await visual(page).getByText(text).click();
  await page.keyboard.press('End');
  await page.keyboard.type(typed);
}
async function margins(page, name) {
  await page.getByRole('tab', { name: 'Layout' }).click();
  await page.getByRole('button', { name: 'Margins' }).click();
  await page.getByRole('menuitemradio', { name }).click();
}
const root = '\\documentclass{article}\n\\usepackage[margin=1in]{geometry}\n\\begin{document}\nRoot text.\n\n\\input{one}\n\n\\input{two}\n\\end{document}\n';

test.beforeEach(async ({ page, context, baseURL }) => {
  await blockExternalRequests(page, context, baseURL, new URL(baseURL).pathname);
  await page.goto(baseURL);
  await expect(source(page)).toBeVisible();
});

test('each file has its own undo that survives opening other files and renaming', async ({ page }) => {
  await upload(page, { 'main.tex': root, 'one.tex': 'One.\n', 'refs.bib': '@misc{a}\n' });
  await expect(source(page)).toHaveValue(root);
  await typeAfter(page, 'Root text.', ' Seen.');
  await expect(source(page)).toHaveValue(/Root text\. Seen\./);
  await item(page, 'one.tex').click();
  await expect(source(page)).toHaveValue('One.\n');
  await typeAfter(page, 'One.', ' Two.');
  await source(page).click();
  await page.keyboard.press('ControlOrMeta+End');
  await page.keyboard.type('Three.');
  await expect(source(page)).toHaveValue('One. Two.\nThree.');
  await item(page, 'refs.bib').click();
  await expect(source(page)).toHaveValue('@misc{a}\n');
  await source(page).fill('@misc{b}\n');

  await item(page, 'main.tex').click();
  await expect(source(page)).toHaveValue(/Seen/);
  // The focus is still on the file in the sidebar.
  await undo(page);
  await expect(source(page)).toHaveValue(root);
  await expect(visual(page)).not.toContainText('Seen.');
  await undo(page);
  await expect(source(page)).toHaveValue(root);

  await item(page, 'one.tex').hover();
  await item(page, 'Rename one.tex').click();
  await page.keyboard.type('first');
  await page.keyboard.press('Enter');
  await item(page, 'first.tex').click();
  await expect(source(page)).toHaveValue('One. Two.\nThree.');
  await undo(page);
  await expect(source(page)).toHaveValue('One. Two.\n');
  await undo(page);
  await expect(source(page)).toHaveValue('One.\n');
  await redo(page);
  await expect(source(page)).toHaveValue('One. Two.\n');

  await item(page, 'refs.bib').click();
  await undo(page);
  await expect(source(page)).toHaveValue('@misc{a}\n');
  await item(page, 'main.tex').click();
  await redo(page);
  await expect(source(page)).toHaveValue(/Root text\. Seen\./);
});

test('margins set from a chapter are undone there, and undo in the root file keeps them', async ({ page }) => {
  await upload(page, { 'main.tex': root, 'one.tex': 'One.\n', 'two.tex': 'Two.\n' });
  await expect(source(page)).toHaveValue(root);
  await typeAfter(page, 'Root text.', ' Seen.');
  await item(page, 'one.tex').click();
  await expect(source(page)).toHaveValue('One.\n');
  await margins(page, /^Narrow/);
  const narrow = page.getByRole('slider', { name: 'Left margin ruler' });
  await expect(narrow).toHaveValue('0.5');

  await item(page, 'main.tex').click();
  await expect(source(page)).toHaveValue(/0\.5in/);
  await undo(page);
  await expect(source(page)).not.toHaveValue(/Seen/);
  await expect(source(page)).toHaveValue(/0\.5in/);
  await undo(page);
  await expect(source(page)).toHaveValue(/0\.5in/);

  await item(page, 'one.tex').click();
  await expect(source(page)).toHaveValue('One.\n');
  await undo(page);
  await expect(narrow).toHaveValue('1');
  await redo(page);
  await expect(narrow).toHaveValue('0.5');
  await undo(page);
  await item(page, 'main.tex').click();
  await expect(source(page)).toHaveValue(root);
});

test('undo keeps a package that another chapter needs, and another project starts without a history', async ({ page }, info) => {
  await upload(page, { 'main.tex': root, 'one.tex': 'One.\n', 'two.tex': 'Two.\n' });
  const code = async name => {
    await item(page, name).click();
    await expect(source(page)).toHaveValue(/^(One|Two)\.\n$/);
    await source(page).fill('\\href{https://example.org}{link}\n');
    await typeAfter(page, 'link', ' more');
  };
  await code('one.tex');
  await code('two.tex');
  await item(page, 'main.tex').click();
  await expect(source(page)).toHaveValue(/\{hyperref\}/);
  await item(page, 'one.tex').click();
  await expect(source(page)).toHaveValue(/more/);
  for (let i = 0; i < 4; i++) await undo(page);
  await expect(source(page)).toHaveValue('One.\n');
  await item(page, 'main.tex').click();
  await expect(source(page)).toHaveValue(/\{hyperref\}/);

  const dir = info.outputPath('Fresh');
  await mkdir(dir, { recursive: true });
  await writeFile(join(dir, 'main.tex'), 'Fresh text\n');
  page.once('dialog', dialog => dialog.accept());
  await page.getByLabel('Import project folder').setInputFiles(dir);
  await expect(page.getByRole('heading', { name: 'Fresh' })).toBeVisible();
  await expect(source(page)).toHaveValue('Fresh text\n');
  await undo(page);
  await expect(source(page)).toHaveValue('Fresh text\n');
});

test('files are created, renamed, moved and deleted in the sidebar with the keyboard and the mouse', async ({ page }) => {
  await newFile(page, 'chapters/intro');
  await expect(item(page, 'chapters/intro.tex')).toHaveAttribute('aria-current', 'page');
  await expect(source(page)).toBeFocused();
  await page.keyboard.type('Typed at once');
  await expect(source(page)).toHaveValue('Typed at once');

  // The buttons of a row show up with the pointer or the focus.
  const rename = item(page, 'Rename chapters/intro.tex');
  await page.mouse.move(700, 400);
  await expect(rename).toBeHidden();
  await item(page, 'chapters/intro.tex').hover();
  await expect(rename).toBeVisible();
  await page.mouse.move(700, 400);
  await item(page, 'chapters/intro.tex').focus();
  await page.keyboard.press('Tab');
  await expect(rename).toBeFocused();
  await page.keyboard.press('Enter');
  const name = page.getByLabel('New name for chapters/intro.tex');
  await expect(name).toBeFocused();
  expect(await name.evaluate(el => el.value.slice(el.selectionStart, el.selectionEnd))).toBe('intro');
  await page.keyboard.press('Escape');
  await expect(item(page, 'chapters/intro.tex')).toBeFocused();
  await page.keyboard.press('F2');
  await page.keyboard.type('start');
  await expect(page.getByText('New path: chapters/start.tex')).toBeVisible();
  await page.keyboard.press('Enter');
  await expect(item(page, 'chapters/start.tex')).toBeFocused();
  await expect(source(page)).toHaveValue('Typed at once');

  // Leaving the field keeps a usable name and drops one that cannot be used.
  await item(page, 'chapters/start.tex').dblclick();
  await page.keyboard.type('begin');
  await page.getByRole('searchbox', { name: 'Search project' }).click();
  await expect(item(page, 'chapters/begin.tex')).toBeVisible();
  await menu(page, /^New file/);
  await page.keyboard.type('main');
  await page.keyboard.press('Enter');
  await expect(sidebar(page).getByRole('alert')).toHaveText('File already exists: main.tex');
  await source(page).click();
  await expect(page.getByLabel('New file name')).toHaveCount(0);

  await item(page, 'chapters').hover();
  await item(page, 'New file in chapters').click();
  await page.keyboard.type('end');
  await page.keyboard.press('Enter');
  await expect(item(page, 'chapters/end.tex')).toBeVisible();
  await item(page, 'main.tex').dragTo(item(page, 'chapters'));
  await expect.poll(() => paths(page)).toEqual(['chapters', 'chapters/begin.tex', 'chapters/end.tex', 'chapters/main.tex']);
  await expect(page.getByLabel('Root TeX file')).toHaveValue('chapters/main.tex');
  await item(page, 'chapters/end.tex').dragTo(page.getByText('Drop .tex files or a folder here'));
  await expect(item(page, 'end.tex')).toBeVisible();

  const answers = [];
  page.on('dialog', dialog => { answers.push(dialog.message()); return answers.length === 1 ? dialog.dismiss() : dialog.accept(); });
  for (let i = 0; i < 2; i++) {
    await item(page, 'chapters').hover();
    await item(page, 'Delete chapters').click();
  }
  await expect.poll(() => paths(page)).toEqual(['end.tex']);
  expect(answers).toEqual(Array(2).fill('Delete chapters and the 2 files in it from the project?'));
});

test('dropped files and folders join the project where they are dropped', async ({ page }, info) => {
  const dir = info.outputPath('drop');
  await Promise.all(['Thesis/parts', 'Thesis/.git'].map(sub => mkdir(join(dir, sub), { recursive: true })));
  const files = { 'Thesis/main.tex': root, 'Thesis/parts/one.tex': 'Part one\n', 'Thesis/.git/HEAD': 'x', 'Thesis/.DS_Store': 'x', 'loose.tex': 'Loose\n', 'one.tex': 'Newer part\n' };
  await Promise.all(Object.entries(files).map(([path, content]) => writeFile(join(dir, path), content)));
  const at = path => join(dir, path);

  // A folder takes the place of the untouched sample.
  await dragFiles(page, [at('Thesis')], sidebar(page));
  await expect(page.getByRole('heading', { name: 'Thesis' })).toBeVisible();
  await expect.poll(() => paths(page)).toEqual(['parts', 'parts/one.tex', 'main.tex']);
  await expect(source(page)).toHaveValue(root);

  // The browser would open a file that is dropped beside the list.
  await dragFiles(page, [at('loose.tex')], source(page));
  await expect(item(page, 'loose.tex')).toHaveAttribute('aria-current', 'page');
  await expect(source(page)).toHaveValue('Loose\n');
  await expect(visual(page)).toContainText('Loose');

  const cancel = await dragFiles(page, [at('one.tex')], item(page, 'parts'), { drop: false });
  await expect(page.getByText('Drop into parts')).toBeVisible();
  await cancel();
  await expect(page.getByText('Drop .tex files or a folder here')).toBeVisible();
  page.once('dialog', dialog => dialog.accept());
  await dragFiles(page, [at('one.tex')], item(page, 'parts'));
  await expect(source(page)).toHaveValue('Newer part\n');
  await undo(page);
  await expect(source(page)).toHaveValue('Part one\n');
  await expect(visual(page)).toContainText('Part one');

  await dragFiles(page, [at('Thesis')], sidebar(page));
  await expect.poll(() => paths(page)).toEqual(['parts', 'parts/one.tex', 'Thesis', 'Thesis/parts', 'Thesis/parts/one.tex', 'Thesis/main.tex', 'loose.tex', 'main.tex']);
});

test('one header holds the project name, the file menu, the view and the tools of the open file', async ({ page }, info) => {
  const header = page.getByRole('banner');
  await expect(header.getByRole('group', { name: 'Editor view' })).toBeVisible();
  await page.getByRole('button', { name: 'File menu' }).click();
  await expect(page.getByRole('menuitem')).toHaveText([/^New file/, /^Import files/, /^Open folder/, /^Export PDF/, /^Export project/, /^Bibliography/, /^Single document/]);
  await page.keyboard.press('Escape');
  await header.getByRole('button', { name: 'Rename project' }).click();
  await page.getByLabel('Project name').fill('a/b');
  await page.keyboard.press('Enter');
  await expect(page.getByRole('alert')).toContainText('valid filename');
  await page.getByLabel('Project name').fill('My Thesis');
  await page.keyboard.press('Enter');
  await expect(header.getByRole('heading', { name: 'My Thesis' })).toBeVisible();
  await expect(header.getByRole('status')).toHaveText('Saved on this browser');
  await header.getByRole('button', { name: 'Find and outline' }).click();
  await expect(page.locator('#source-find-query')).toBeVisible();
  await page.reload();
  await expect(header.getByRole('heading', { name: 'My Thesis' })).toBeVisible();
  await newFile(page, 'refs.bib');
  await expect(header.getByRole('heading', { name: 'refs.bib' })).toBeVisible();
  await expect(header.getByRole('group', { name: 'Editor view' })).toHaveCount(0);
  for (const width of [1440, 768, 390]) {
    await page.setViewportSize({ width, height: 800 });
    await page.screenshot({ path: info.outputPath('header-' + width + '.png'), caret: 'initial' });
    expect(await page.evaluate(() => document.documentElement.scrollWidth - innerWidth)).toBeLessThanOrEqual(0);
  }
});

test('a file from Windows keeps its line endings when it is edited, and undo still goes back line by line', async ({ page }) => {
  await page.getByLabel('Import project files').setInputFiles([
    { name: 'main.tex', mimeType: 'text/plain', buffer: Buffer.from('\\documentclass{article}\r\n\\begin{document}\r\nOne\r\n\\end{document}\r\n') },
    { name: 'refs.bib', mimeType: 'text/plain', buffer: Buffer.from('% a\r\n% b\r\n') },
  ]);
  const stored = path => page.evaluate(path => new Promise((resolve, reject) => {
    const open = indexedDB.open('texure-projects', 1);
    open.onerror = () => reject(open.error);
    open.onsuccess = () => {
      const store = open.result.transaction('projects', 'readonly').objectStore('projects');
      const keys = store.getAllKeys(), values = store.getAll();
      values.onsuccess = () => { open.result.close(); resolve(values.result[keys.result.findIndex(key => Array.isArray(key) && key[1] === path)]); };
    };
  }), path);
  const field = page.getByRole('textbox', { name: 'LaTeX source' });
  for (const [path, before] of [['refs.bib', '% a\r\n% b\r\n'], ['main.tex', '\\documentclass{article}\r\n\\begin{document}\r\nOne\r\n\\end{document}\r\n']]) {
    await page.getByRole('button', { name: path, exact: true }).click();
    await expect(field).toHaveValue(before.replaceAll('\r\n', '\n'));
    await field.evaluate(input => { input.focus(); input.setSelectionRange(input.value.length, input.value.length); });
    await page.keyboard.type('% two\n% three words');
    await expect.poll(() => stored(path)).toBe(before + '% two\r\n% three words');
    await page.keyboard.press('ControlOrMeta+z');
    await expect(field).toHaveValue((before + '% two\n').replaceAll('\r\n', '\n'));
    for (let i = 0; i < 6; i++) await page.keyboard.press('ControlOrMeta+z');
    await expect.poll(() => stored(path)).toBe(before);
  }
});

test('a name that is being typed is kept when another command starts', async ({ page }) => {
  await page.getByRole('button', { name: 'New file', exact: true }).click();
  await page.keyboard.type('one');
  await page.getByRole('button', { name: 'File menu' }).click();
  await page.getByRole('menuitem', { name: /^New file/ }).click();
  await expect(page.getByRole('button', { name: 'one.tex', exact: true })).toBeVisible();
  await expect(page.getByLabel('New file name')).toBeFocused();
  await page.keyboard.type('two');
  await page.getByRole('button', { name: 'one.tex', exact: true }).click();
  await expect(page.getByRole('button', { name: 'two.tex', exact: true })).toBeVisible();
  await expect(page.getByRole('button', { name: 'one.tex', exact: true })).toHaveAttribute('aria-current', 'page');
});
