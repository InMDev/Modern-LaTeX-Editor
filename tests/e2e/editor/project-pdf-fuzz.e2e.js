import { test, expect } from '@playwright/test';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { blockExternalRequests } from '../../support/documentJourney';
import { pdfLines } from '../../support/pdf';

const SEED = Number(process.env.TEXURE_FUZZ_SEED || 22122026);
const seedOf = info => SEED + 1000 * info.repeatEachIndex;
const PROJECTS = Number(process.env.TEXURE_FUZZ_RUNS || 14);
const ROUNDS = Number(process.env.TEXURE_FUZZ_ROUNDS || 12);

const source = page => page.getByRole('textbox', { name: 'LaTeX source' });
const pane = page => page.getByRole('region', { name: 'Project PDF preview' });
const toEnd = page => source(page).evaluate(field => { field.focus(); field.setSelectionRange(field.value.length, field.value.length); });
const files = page => page.getByRole('navigation', { name: 'Project files' });
const fileButton = (page, path) => files(page).getByRole('button', { name: path, exact: true });
const saved = page => expect(page.getByRole('status').filter({ hasText: 'Saved on this browser' })).toBeVisible();
const documentWith = (body, preamble = '') => '\\documentclass{article}\n' + preamble + '\\begin{document}\n' + body + '\n\\end{document}\n';

function generator(seed) {
  let state = seed >>> 0;
  const next = () => {
    state = (state + 0x6D2B79F5) >>> 0;
    let t = Math.imul(state ^ (state >>> 15), state | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 2 ** 32;
  };
  const int = n => Math.floor(next() * n);
  return { int, pick: list => list[int(list.length)], chance: p => next() < p };
}

// Letters that TeX never joins into one glyph, between capitals that nothing else on the page uses.
function markers() {
  let count = 0;
  return () => {
    let word = '';
    for (let n = count++, i = 0; i < 4; i++, n = Math.floor(n / 6)) word += 'abdegh'[n % 6];
    return 'Q' + word + 'Z';
  };
}
const markersIn = bytes => pdfLines(bytes).map(line => line.text).join('').match(/Q[abdegh]{4}Z/g) ?? [];

// Each block says which words it has to put on the page. The other words must not get there.
const blocks = {
  prose: m => { const a = m(); return ['Words ' + a + ' and \\textbf{' + 'bold}.', [a]]; },
  heading: m => { const a = m(); return ['\\section{' + a + '}', [a]]; },
  comment: m => { const a = m(); return [a + '. % ' + m() + ' \\begin{tikzpicture}\n% \\begin{multicols}{2} ' + m(), [a]]; },
  minted: (m, r) => { const [a, b] = [m(), m()]; return ['\\begin{minted}' + r.pick(['', '[linenos, fontsize=\\small, unknown=1]']) + '{' + r.pick(['python', 'rust', 'text', 'toml']) + '}\n' + a + ' = {1}\n\n  ' + b + ' # ü % $\n\\end{minted}', [a, b]]; },
  listing: (m, r) => { const [a, b] = [m(), m()]; return ['\\begin{lstlisting}' + r.pick(['', '[language=Java]', '[language=yaml]', '[language=[Sharp]C]', '[language={}]']) + '\n' + a + '\n% ' + b + '\n\\end{lstlisting}', [a, b]]; },
  verbatim: m => { const [a, b] = [m(), m()]; return ['\\begin{verbatim}\n\\begin{document} % ' + a + '\n\\usepackage{minted} ' + b + '\n\\end{verbatim}', [a, b]]; },
  inline: m => { const [a, b] = [m(), m()]; return ['Call \\mintinline{python}|' + a + '| or \\verb|\\end{document}%' + b + '|.', [a, b]]; },
  tikz: m => { const a = m(); return ['\\begin{tikzpicture}\\node[draw] {' + a + '};\\end{tikzpicture}', [a]]; },
  figure: m => { const [a, b, c] = [m(), m(), m()]; return ['\\begin{center}\n\\resizebox{4cm}{!}{\\begin{tikzpicture}\\node {' + a + '};\\end{tikzpicture}}\n\\end{center}\n\\begin{minted}{kotlin}\n' + b + '\n\\end{minted}\n\n\\begin{tabular}{l}\\mintinline{c}{' + c + '_x}\\end{tabular}', [a, b, c]]; },
  commented: m => { const a = m(); return ['% \\begin{minted}{python}\n% ' + m() + '\n% \\end{minted}\n' + a, [a]]; },
  link: m => { const a = m(); return ['\\href{https://example.org/a%20b}{' + a + '}', [a]]; },
  columns: m => { const [a, b] = [m(), m()]; return ['\\begin{multicols}{2}\n' + a + '\n\n\\columnbreak\n' + b + '\n\\end{multicols}', [a, b]]; },
  legacy: m => { const [a, b] = [m(), m()]; return ['\\colorbox{transparent}{' + a + '} \\textcolor{transparent}{' + b + '}', [a, b]]; },
};

function generateProject(r) {
  const next = markers();
  const fragment = r.chance(0.25);
  const preamble = fragment ? '' : r.pick(['', '\\usepackage{minted}\n', '\\usepackage{house}\n', '\\usepackage[T1]{fontenc}\n\\usepackage{tikz}\n']);
  const folder = r.pick(['', 'paper/', 'My Thesis/v 2/', 'Übung/図/']);
  const root = folder + r.pick(['main.tex', 'my thesis.tex', 'größe.tex', 'ROOT.TEX', 'a.tex.tex', '-draft.tex', '100%.tex', '.a~b.tex']);
  const section = () => {
    const made = Array.from({ length: 1 + r.int(4) }, () => r.pick(Object.values(blocks))(next, r));
    return { text: made.map(([text]) => text).join('\n\n'), words: made.flatMap(([, words]) => words) };
  };
  const opening = section();
  const chapters = Array.from({ length: 1 + r.int(3) }, (_, i) => ({
    ...section(), path: r.pick(['', 'parts/', 'more parts/']) + r.pick(['one', 'kapitel ü', 'v1.2-text']) + i,
    command: r.pick(fragment ? ['input'] : ['input', 'include']),
  }));
  const eol = r.pick(['\n', '\r\n']);
  const write = text => text.replace(/\n/g, eol);
  const body = opening.text + '\n\n' + chapters.map(({ command, path }) => '\\' + command + '{' + path + '}\n\n').join('');
  const cited = !fragment && r.chance(0.4) ? next() : null;
  const written = {
    [root]: write(fragment ? body : documentWith(body + (cited ? '\\nocite{key}\\bibliographystyle{plain}\\bibliography{../refs/all}\n' : ''), preamble)),
    ...Object.fromEntries(chapters.map(({ path, text }) => [folder + path + '.tex', write(text + '\n')])),
    [folder + 'house.sty']: '\\RequirePackage{listings,multicol}\n\\lstset{basicstyle=\\ttfamily}\n',
    'unused/old.tex': documentWith(next() + ' \\nosuchcommand'), 'unused/data.bin': Buffer.from([0, 255, r.int(256)]),
  };
  if (cited) written[join(folder, '../refs/all.bib').replace(/^(\.\.\/)+/, '')] = '@book{key, title={' + cited + '}, author={Ann Bo}, year=2020, publisher={P}}\n';
  // A bibliography above a top-level root has no place in the project.
  if (cited && !folder) written[root] = written[root].replace('../refs/all', 'refs/all');
  return { root, files: written, words: [...opening.words, ...chapters.flatMap(({ words }) => words), ...(cited ? [cited] : [])] };
}

async function openFolder(page, directory, project) {
  for (const [path, content] of Object.entries(project.files)) {
    await mkdir(dirname(join(directory, path)), { recursive: true });
    await writeFile(join(directory, path), content);
  }
  await page.getByLabel('Import project folder').setInputFiles(directory);
  await expect(page.getByRole('heading', { name: directory.split('/').pop() })).toBeVisible();
  await page.getByLabel('Root TeX file').selectOption(project.root);
  await saved(page);
}
const storedFiles = page => page.evaluate(() => new Promise((resolve, reject) => {
  const open = indexedDB.open('texure-projects', 1);
  open.onerror = () => reject(open.error);
  open.onsuccess = () => {
    const store = open.result.transaction('projects', 'readonly').objectStore('projects');
    const keys = store.getAllKeys(), values = store.getAll();
    values.onsuccess = () => {
      open.result.close();
      resolve(Object.fromEntries(keys.result.flatMap((key, i) => Array.isArray(key) ? [[key[1], typeof values.result[i] === 'string' ? values.result[i] : [...values.result[i]]]] : [])));
    };
  };
}));

async function startExport(page) {
  await page.getByRole('button', { name: 'File menu' }).click();
  await page.getByRole('menuitem', { name: /^Export PDF/ }).click();
}
// Resolves to the PDF, or to what the page says went wrong.
async function outcome(page, download) {
  const failure = page.getByRole('alert').first();
  await Promise.race([download, failure.waitFor({ timeout: 140_000 })]);
  if (await failure.isVisible()) return { error: [await failure.textContent(), ...(await pane(page).locator('pre').allTextContents()).flatMap(log => log.match(/^(?:! |l\.\d).*/gm) ?? [])].join('\n') };
  const file = await download;
  return { name: file.suggestedFilename(), bytes: await readFile(await file.path()) };
}

// Every compile of a project with siunitx fetches a bundle first. Holding that request keeps the export running.
async function holdCompiler(page) {
  let held, release, arrived;
  await page.route('**/siunitx-*.json', async route => { arrived?.(); await held; await route.continue(); });
  return {
    hold() {
      held = new Promise(resolve => { release = resolve; });
      return new Promise(resolve => { arrived = resolve; });
    },
    release: () => release(),
  };
}

test.beforeEach(async ({ page, context, baseURL }) => {
  test.setTimeout(240_000);
  page.on('dialog', dialog => dialog.accept());
  await blockExternalRequests(page, context, baseURL, new URL(baseURL).pathname);
  await page.goto(baseURL);
  await expect(source(page)).toBeVisible();
});

test('generated projects put every word on the page in order and leave the files alone', async ({ page }, info) => {
  let words = 0;
  const seed = seedOf(info);
  for (let n = 0; n < PROJECTS; n++) {
    const project = generateProject(generator(seed + n));
    const about = 'seed ' + (seed + n) + '\n' + JSON.stringify(project, null, 1);
    await openFolder(page, info.outputPath('Book' + n), project);
    const before = await storedFiles(page);
    const download = page.waitForEvent('download', { timeout: 140_000 });
    download.catch(() => {});
    await startExport(page);
    const result = await outcome(page, download);
    expect(result.error, about).toBeUndefined();
    // Browsers do not save a file under a hidden name.
    expect(result.name).toBe(project.root.split('/').pop().replace(/^\.|\.tex$/gi, '') + '.pdf');
    expect(markersIn(result.bytes), about).toEqual(project.words);
    expect(await storedFiles(page), about).toEqual(before);
    for (const [path, content] of Object.entries(project.files)) expect(before[path], about).toEqual(typeof content === 'string' ? content : [...content]);
    words += project.words.length;
  }
  expect(words).toBeGreaterThanOrEqual(PROJECTS * 3);
});

test('work during an export never changes, loses or silences it', async ({ page }, info) => {
  const r = generator(seedOf(info));
  const next = markers();
  const compiler = await holdCompiler(page);
  const model = new Map([['main.tex', []], ['one.tex', []], ['two.tex', []]]);
  const chapter = words => words.join(' ') + '\n';
  const main = broken => documentWith('Start.\n\n\\input{one}\n\n\\input{two}' + (broken ? '\\nosuchcommand' : ''), '\\usepackage{siunitx}\n');
  await page.getByLabel('Import project files').setInputFiles([...model.keys()].map(name => ({
    name, mimeType: 'text/plain', buffer: Buffer.from(name === 'main.tex' ? main(false) : chapter(model.get(name))),
  })));
  await saved(page);
  const log = [];
  let names = { one: 'one.tex', two: 'two.tex' };
  let current = 'main.tex';
  const open = async path => { await fileButton(page, path).click(); current = path; await expect(fileButton(page, path)).toHaveAttribute('aria-current', 'page'); };
  const rename = async (from, to) => {
    await fileButton(page, from).hover();
    await fileButton(page, 'Rename ' + from).click();
    await page.getByLabel('New name for ' + from).fill('/' + to);
    await page.keyboard.press('Enter');
    await expect(fileButton(page, to)).toBeVisible();
    if (current === from) current = to;
  };
  const actions = {
    async type() {
      const key = r.pick(['one', 'two']);
      const word = next();
      await open(names[key]);
      await toEnd(page);
      await page.keyboard.type(word + ' ');
      await expect(source(page)).toHaveValue(new RegExp(word));
      model.get(key + '.tex').push(word);
    },
    async switch() { await open(r.pick(['main.tex', names.one, names.two])); },
    async rename() {
      const key = r.pick(['one', 'two']);
      const to = r.pick(['moved/', 'other/', '']) + key + r.int(100) + '.tex';
      if (to === names[key]) return;
      await rename(names[key], to);
      names = { ...names, [key]: to };
    },
    async create() {
      const name = 'extra' + log.length;
      await page.getByRole('button', { name: 'New file', exact: true }).click();
      await page.getByLabel('New file name').fill(name);
      await page.keyboard.press('Enter');
      await expect(fileButton(page, name + '.tex')).toHaveAttribute('aria-current', 'page');
      await page.keyboard.type(next());
      current = name + '.tex';
    },
    async sidebar() {
      await page.getByRole('button', { name: 'Project files panel' }).click();
      await page.getByRole('button', { name: 'Project files panel' }).click();
      await expect(files(page)).toBeVisible();
    },
  };
  let steps = 0;
  for (let round = 0; round < ROUNDS; round++) {
    const broken = round % 4 === 3;
    // Every round starts from files that build, whatever the last one left behind.
    for (const key of ['one', 'two']) if (names[key] !== key + '.tex') await rename(names[key], key + '.tex');
    names = { one: 'one.tex', two: 'two.tex' };
    await open('main.tex');
    await source(page).fill(main(broken));
    await saved(page);
    const expected = [...model.get('one.tex'), ...model.get('two.tex')];
    const compiling = compiler.hold();
    const download = page.waitForEvent('download', { timeout: 140_000 });
    download.catch(() => {});
    await startExport(page);
    await compiling;
    log.push(broken ? 'broken export' : 'export');
    for (let i = 0, n = 2 + r.int(5); i < n; i++) {
      const name = r.pick(Object.keys(actions));
      log.push(name);
      await actions[name]();
      steps++;
    }
    await expect(page.getByText(/^Exporting PDF:/)).toBeVisible();
    compiler.release();
    const result = await outcome(page, download);
    const about = 'seed ' + seedOf(info) + ' ' + log.join(', ');
    if (broken) expect(result.error, about).toMatch(/The PDF was not exported|compilation failed/);
    else {
      expect(result.error, about).toBeUndefined();
      expect(result.name, about).toBe('main.pdf');
      expect(markersIn(result.bytes), about).toEqual(expected);
    }
    await expect(page.getByText(/^Exporting PDF:/)).toHaveCount(0);
  }
  expect(steps).toBeGreaterThanOrEqual(ROUNDS * 2);
});

test('a second export or a preview has to wait, and an export after a preview gives the same PDF', async ({ page }) => {
  const compiler = await holdCompiler(page);
  const downloads = [];
  // A browser without a PDF viewer also downloads what the preview frame shows, under a name of its own.
  page.on('download', download => { if (download.suggestedFilename() === 'main.pdf') downloads.push(download); });
  await page.getByLabel('Import project files').setInputFiles([{ name: 'main.tex', mimeType: 'text/plain', buffer: Buffer.from(documentWith('QabdeZ', '\\usepackage{siunitx}\n')) }]);
  await saved(page);
  const preview = page.getByRole('button', { name: 'Preview PDF' });
  const menuItem = name => page.getByRole('menuitem', { name });

  let compiling = compiler.hold();
  await page.getByRole('button', { name: 'File menu' }).click();
  await menuItem(/^Export PDF/).dblclick();
  await compiling;
  await expect(preview).toBeDisabled();
  await page.getByRole('button', { name: 'File menu' }).click();
  await expect(menuItem(/^Exporting…/)).toBeDisabled();
  await page.keyboard.press('Escape');
  compiler.release();
  await expect(preview).toBeEnabled({ timeout: 140_000 });
  await expect.poll(() => downloads.length).toBe(1);

  compiling = compiler.hold();
  await preview.click();
  await compiling;
  await page.getByRole('button', { name: 'File menu' }).click();
  await expect(menuItem(/^Export PDF/)).toBeDisabled();
  await page.keyboard.press('Escape');
  compiler.release();
  const link = page.getByRole('link', { name: 'Download PDF' });
  await expect(link).toBeVisible({ timeout: 60_000 });
  await link.click();
  await expect.poll(() => downloads.length).toBe(2);
  await startExport(page);
  await expect.poll(() => downloads.length).toBe(3);
  const [first, shown, exported] = await Promise.all(downloads.map(async download => readFile(await download.path())));
  expect(exported.equals(shown)).toBe(true);
  expect(markersIn(first)).toEqual(['QabdeZ']);
});

test('a failed export still says so to someone who keeps typing', async ({ page }) => {
  const compiler = await holdCompiler(page);
  await page.getByLabel('Import project files').setInputFiles([{ name: 'main.tex', mimeType: 'text/plain',
    buffer: Buffer.from(documentWith('Text \\nosuchcommand', '\\usepackage{siunitx}\n')) }]);
  await saved(page);
  const compiling = compiler.hold();
  await startExport(page);
  await compiling;
  await toEnd(page);
  await page.keyboard.type('% more');
  compiler.release();
  await expect(page.getByRole('alert')).toContainText('The PDF was not exported', { timeout: 140_000 });
  await page.keyboard.type(' words');
  await expect(source(page)).toHaveValue(/% more words$/);
  await expect(page.getByRole('alert')).toContainText('The PDF was not exported');
});
