import { test, expect } from '@playwright/test';
import { blockExternalRequests } from '../../support/documentJourney';
import { choose, openLayout } from '../../support/layoutTab';

// Random work in a project with a root file, two chapters and a bibliography, checked against a list of the texts seen
// before. The model knows nothing of the editor: it only compares what the project holds after each press.
const OPS = Number(process.env.TEXURE_FUZZ_OPS ?? 200);
const SEEDS = (process.env.TEXURE_FUZZ_SEED ?? '102,103,104').split(',').map(Number);
const ROOT = 'main.tex';
const start = {
  [ROOT]: '\\documentclass{article}\n\\usepackage[margin=1in]{geometry}\n\\begin{document}\nRoot alpha text.\n\nRoot omega text.\n\n\\input{one}\n\n\\input{two}\n\\end{document}\n',
  'one.tex': 'One alpha text.\n\nOne omega text.\n',
  'two.tex': '\\section{Two alpha}\n\nTwo omega text.\n',
  'refs.bib': '@misc{alpha,\n  title = {Omega text},\n}\n',
};
const TEX = Object.keys(start).filter(path => path.endsWith('.tex'));

const source = page => page.getByRole('textbox', { name: 'LaTeX source' });
const visual = page => page.getByRole('textbox', { name: 'Visual editor' });
const button = (page, name) => page.getByRole('button', { name, exact: true });
const item = (page, name) => page.getByRole('navigation', { name: 'Project files' }).getByRole('button', { name, exact: true });

function random(seed) {
  let state = seed >>> 0;
  const next = () => {
    state = state + 0x6d2b79f5 >>> 0;
    let t = Math.imul(state ^ state >>> 15, state | 1);
    t ^= t + Math.imul(t ^ t >>> 7, t | 61);
    return (t ^ t >>> 14) >>> 0;
  };
  const below = n => next() % n;
  return { below, pick: list => list[below(list.length)], chance: percent => below(100) < percent };
}

// Everything that is on the disk and on the page. `drawn` is what the next key press on the page would write to the
// file, and `fresh` is the same for a page that is drawn from the file now.
const look = page => page.evaluate(async () => {
  const [{ latexToHtml, htmlToLatex }, { sanitizeEditorHtml }] =
    await Promise.all([import('/src/lib/latex.js'), import('/src/lib/sanitize.js')]);
  const request = (target, done) => new Promise((resolve, reject) => {
    target[done] = () => resolve(target.result);
    target.onerror = target.onabort = () => reject(target.error);
  });
  while (!/^(?:Saved|Autosaves) on this browser$/.test(document.querySelector('header [role="status"]')?.textContent)) {
    await new Promise(resolve => requestAnimationFrame(resolve));
  }
  const db = await request(indexedDB.open('texure-projects', 1), 'onsuccess');
  const store = db.transaction('projects').objectStore('projects');
  const { paths, activePath } = await request(store.get('/'), 'onsuccess');
  const files = Object.fromEntries(await Promise.all(paths.map(async path => [path, await request(store.get(['/', path]), 'onsuccess')])));
  db.close();
  const root = document.querySelector('.latex-render-visual-editor');
  const input = document.querySelector('textarea[aria-label="LaTeX source"]');
  const state = { files, open: activePath, input: input && input.value };
  if (root) {
    const copy = document.createElement('div');
    copy.innerHTML = sanitizeEditorHtml(latexToHtml(files[activePath]));
    Object.assign(state, { html: root.innerHTML.replace(/ (?:style=""|target="_blank"|rel="[^"]*"|draggable="[^"]*")/g, ''), text: root.innerText, drawn: htmlToLatex(root), fresh: htmlToLatex(copy) });
  }
  return state;
});

// The parts of the root file that are changed on their own. The last option for a side of the page counts.
function partsOf(text) {
  const at = text.indexOf('\\begin{document}');
  const lines = text.slice(0, at).split('\n').filter(Boolean);
  const packages = lines.filter(line => /^\\usepackage\{/.test(line));
  const margins = {};
  for (const [, side, size] of (/\[(.*)\]\{geometry\}/.exec(text)?.[1] ?? '').matchAll(/(\w+)=([\d.]+)in/g)) {
    for (const name of side === 'margin' ? ['left', 'right', 'top', 'bottom'] : [side]) margins[name] = Number(size);
  }
  return { body: text.slice(at), packages, setup: JSON.stringify([lines.filter(line => !packages.includes(line) && !/geometry/.test(line)), margins.left, margins.right, margins.top, margins.bottom]) };
}
// Drawing a page drops blank space at the ends of a paragraph, and list items without text.
const tidy = latex => latex.replace(/^[^\S\n]*\\item[^\S\n]*\n/gm, '').replace(/(\\relax)\n\n|\n\n(\\par\})/g, '$1\n$2')
  .split('\n').map(line => line.replace(/\s+/g, ' ').trim()).join('\n').replace(/\n{2,}/g, '\n\n').trim();
const needs = files => TEX.some(path => /\\href\{/.test(files[path]));

// Puts the caret after a word, or selects it when `edge` is false. Links can be left out. False when there are no words.
async function put(page, where, text, edge, links = true) {
  return visual(page).evaluate((root, [where, text, edge, links]) => {
    const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
    const nodes = [];
    const locked = links ? '[contenteditable="false"]' : '[contenteditable="false"], a';
    while (walker.nextNode()) if (walker.currentNode.data.trim() && !walker.currentNode.parentElement.closest(locked)) nodes.push(walker.currentNode);
    if (!nodes.length) return false;
    root.focus();
    const node = nodes[where % nodes.length];
    const words = Array.from(node.data.matchAll(/\S+/g));
    const word = words[text % words.length];
    if (edge) getSelection().collapse(node, word.index + word[0].length);
    else getSelection().setBaseAndExtent(node, word.index, node, word.index + word[0].length);
    return true;
  }, [where, text, edge, links]);
}

async function run(page, seed, log) {
  const r = random(seed);
  const past = Object.fromEntries(Object.keys(start).map(path => [path, []]));
  const future = Object.fromEntries(Object.keys(start).map(path => [path, []]));
  const count = {};
  let view = 'Split';
  let clock = Date.UTC(2026, 0, 1);
  let words = 0;
  // A command that leaves the page as it is can still write the file in the spelling of the page. That is not a step, and
  // the next one goes back to the spelling of the author.
  const spelling = {};
  let crossed = false;
  // Margins that one file sets, or takes back, cover the ones that the others set before.
  const cover = (path, before, after) => {
    if (partsOf(before[ROOT]).setup === partsOf(after[ROOT]).setup) return;
    for (const other of Object.keys(start).filter(other => other !== path)) {
      for (const step of [...past[other], ...future[other]]) {
        if (partsOf(step.before[ROOT]).setup === partsOf(step.after[ROOT]).setup) continue;
        step.covered = crossed = true;
      }
    }
  };
  const setups = new Set([partsOf(start[ROOT]).setup]);
  let now = await look(page);
  expect(now.files).toEqual(start);

  const tick = () => page.clock.setFixedTime(clock += 5000);
  const word = () => 'w' + (words++).toString(36) + r.pick(['', 'é', '𝛼', ' and', ' 50']);
  const consistent = state => {
    expect(state.input ?? state.files[state.open], 'the source pane shows the file').toBe(state.files[state.open]);
    if (state.html !== undefined) expect(tidy(state.drawn), 'the visual page shows the file').toBe(tidy(state.fresh));
  };

  const at = (edge, links) => put(page, r.below(99), r.below(99), edge, links);
  const edits = {
    'type in the source': async () => {
      await source(page).click();
      const text = await source(page).inputValue();
      const spots = Array.from(text.matchAll(/(?:alpha|omega|text\.|w\w+)(?=[\s}.,])/gi), match => match.index + match[0].length);
      const spot = spots.length ? r.pick(spots) : 0;
      await source(page).evaluate((el, at) => el.setSelectionRange(at, at), spot);
      await page.keyboard.type(' ' + word());
    },
    'paste in the source': async () => {
      const text = await source(page).inputValue();
      const at = r.pick(Array.from(text.matchAll(/\n\n|$/g), match => match.index).filter(at => !text.includes('\\begin{document}') || (at > text.indexOf('\\begin{document}') && at < text.length))) ?? text.length;
      const added = r.pick([`\n\nNew ${word()} line.`, `\n\n\\subsection{Part ${word()}}`, `\n\n\\textbf{Strong ${word()}} rest`, `\n\n\\begin{itemize}\n\\item ${word()}\n\\end{itemize}`]);
      await source(page).fill(text.slice(0, at) + added + text.slice(at));
    },
    'type on the page': async () => { if (await at(true)) await page.keyboard.type(' ' + word()); },
    'Enter on the page': async () => { if (await at(true)) await page.keyboard.press('Enter'); },
    'delete on the page': async () => { if (await at(false)) await page.keyboard.press('Backspace'); },
    bold: async () => { if (!await at(false)) return; await home(); await button(page, 'Bold').click(); },
    heading: async () => {
      if (!await at(true)) return;
      await home();
      await button(page, 'Heading Styles').click();
      await page.getByRole('menuitem').nth(r.below(4)).click();
    },
    list: async () => { if (!await at(true)) return; await home(); await button(page, r.pick(['Bullet List', 'Numbered List'])).click(); },
    link: async () => {
      if (!await at(false, false)) return;
      await page.getByRole('tab', { name: 'Insert', exact: true }).click();
      page.once('dialog', dialog => dialog.accept('https://example.org/' + words++));
      await button(page, 'Link').click();
    },
    margins: async () => { await openLayout(page); await choose(page, 'Margins', r.pick(['Narrow', 'Moderate', 'Wide', 'Normal'])); },
    indent: async () => {
      if (!await at(true)) return;
      await openLayout(page);
      const field = page.getByLabel(r.pick(['Indent left (in)', 'Indent right (in)']), { exact: true });
      await field.fill(String(r.pick([0, 0.3, 0.5, 1])));
      await field.press('Enter');
    },
  };
  const home = () => page.getByRole('tab', { name: 'Home', exact: true }).click();
  const names = Object.keys(edits);

  const show = async (path, name) => {
    if (path !== now.open) await item(page, path).click();
    if (name && name !== view) { await button(page, name).click(); view = name; }
    now = await look(page);
    expect(now.open).toBe(path);
  };

  const edit = async name => {
    const before = now;
    await tick();
    await edits[name]();
    now = await look(page);
    consistent(now);
    const path = before.open;
    for (const other of Object.keys(start)) {
      if (other !== path && other !== ROOT) expect(now.files[other], other + ' is not open').toBe(before.files[other]);
    }
    const parts = [before, now].map(({ files }) => partsOf(files[ROOT]));
    setups.add(parts[1].setup);
    cover(path, before.files, now.files);
    if (path !== ROOT) expect(parts[1].body, 'a chapter writes only the setup of the root file').toBe(parts[0].body);
    if (path !== ROOT && now.files[ROOT] !== before.files[ROOT]) delete spelling[ROOT];
    const changed = now.files[path] !== before.files[path] || now.files[ROOT] !== before.files[ROOT];
    if (!changed && now.html === before.html) return;
    if (!name.endsWith('in the source') && now.html === before.html && parts[0].setup === parts[1].setup && (path === ROOT || now.files[ROOT] === before.files[ROOT])) {
      spelling[path] ??= before.files[path];
      return;
    }
    future[path] = [];
    past[path].push({ name, changed, before: { ...before.files, [path]: spelling[path] ?? before.files[path] }, after: now.files });
    delete spelling[path];
    count[name] = (count[name] ?? 0) + 1;
  };

  const travel = async direction => {
    const [from, to, kept, wanted] = direction === 'undo' ? [past, future, 'after', 'before'] : [future, past, 'before', 'after'];
    const before = now;
    const path = before.open;
    // What the open file shows: its own text, the margins of the page and the page itself.
    const textIn = files => path === ROOT ? partsOf(files[ROOT]).body : files[path];
    const shown = state => [textIn(state.files), partsOf(state.files[ROOT]).setup, state.html];
    const rewrites = step => textIn(step.before) !== textIn(step.after);
    await tick();
    const place = r.below(4);
    if (before.html !== undefined && place === 0) await visual(page).focus();
    else if (before.input !== null && place === 1) await source(page).focus();
    else if (place === 2) await item(page, path).focus();
    const command = button(page, direction === 'undo' ? 'Undo' : 'Redo');
    if (before.html !== undefined && from[path].some(rewrites)) await expect(command).toBeEnabled();
    if (place === 3 && before.html !== undefined && await command.isEnabled()) await command.click();
    else await page.keyboard.press(direction === 'undo' ? 'ControlOrMeta+z' : 'ControlOrMeta+Shift+z');
    now = await look(page);
    consistent(now);
    for (const other of Object.keys(start)) {
      if (other !== path && other !== ROOT) expect(now.files[other], other + ' is not open').toBe(before.files[other]);
    }
    count[direction] = (count[direction] ?? 0) + 1;
    const [is, was] = [now.files, before.files].map(files => partsOf(files[ROOT]));
    if (path !== ROOT) {
      expect(is.body, 'a chapter leaves the text of the root file alone').toBe(was.body);
      if (now.files[ROOT] !== before.files[ROOT]) delete spelling[ROOT];
    }
    cover(path, before.files, now.files);
    if (needs(now.files)) expect(is.packages, 'links still need their package').toEqual(expect.arrayContaining(was.packages));
    const visible = JSON.stringify(shown(now)) !== JSON.stringify(shown(before));
    const steps = from[path];
    while (steps.length) {
      const step = steps.pop();
      const [expected, own] = [step[wanted], step[kept]].map(files => partsOf(files[ROOT]).setup);
      // The margins go back with the step that set them, unless another file has set them since. With margins from two
      // files, undo can also leave the ones that were set before both.
      const setup = expected === own ? was.setup : expected;
      const settled = is.setup === setup || (step.covered && setups.has(is.setup));
      if (visible && settled && textIn(now.files) === textIn(step[wanted])) {
        to[path].push({ ...step, [kept]: { ...step[kept], [path]: spelling[path] ?? step[kept][path] } });
        delete spelling[path];
        return true;
      }
      // A step is passed over when nothing of it is left: it changed only the look of a page that was drawn again, or
      // only margins that another file has set since.
      if (rewrites(step) || (expected !== own && !step.covered)) {
        expect(visible, `${direction} of ${step.name} shows something`).toBe(true);
        expect(textIn(now.files), `${direction} of ${step.name}`).toBe(textIn(step[wanted]));
        if (!settled) expect(is.setup, `${direction} of ${step.name} in the setup`).toBe(setup);
      }
    }
    expect(shown(now), 'nothing is left to ' + direction).toEqual(shown(before));
    return false;
  };

  const redraw = async () => {
    const before = now;
    await show(now.open, 'Source');
    await show(now.open, before.html === undefined || r.chance(50) ? 'Split' : 'Visual');
    expect(now.files).toEqual(before.files);
    consistent(now);
    if (before.html !== undefined) expect(now.text.replace(/\s+/g, ' ').trim(), 'the page reads the same after it is drawn again').toBe(before.text.replace(/\s+/g, ' ').trim());
  };

  for (let i = 0; i < OPS; i++) {
    const roll = r.below(100);
    const bib = now.open.endsWith('.bib');
    let name = roll < 48 ? r.pick(names) : roll < 68 ? 'undo' : roll < 78 ? 'redo' : roll < 91 ? 'switch file' : bib ? 'type in the source' : 'switch view';
    if (names.includes(name)) {
      if (bib && !name.endsWith('in the source')) name = 'type in the source';
      if (name.endsWith('in the source') && !bib && view === 'Visual') name = 'type on the page';
      if (!name.endsWith('in the source') && view === 'Source') name = 'type in the source';
    }
    const path = name === 'switch file' ? r.pick(Object.keys(start).filter(path => path !== now.open)) : now.open;
    log.push(`${i} ${name} ${path} ${view}`);
    if (name === 'switch file') { const before = now; await show(path); expect(now.files).toEqual(before.files); consistent(now); }
    else if (name === 'switch view') await redraw();
    else if (names.includes(name)) await edit(name);
    else await travel(name);
  }

  // Chapters first: they take back what they wrote to the root file.
  for (const path of ['one.tex', 'two.tex', 'refs.bib', ROOT]) {
    await show(path);
    log.push('undo all in ' + path);
    for (let more = true; more;) more = await travel('undo');
    if (path !== ROOT) expect(now.files[path]).toBe(start[path]);
  }
  const [end, begin] = [now.files[ROOT], start[ROOT]].map(partsOf);
  expect(end.body).toBe(begin.body);
  if (!crossed) expect(end.setup).toBe(begin.setup);
  return { count, crossed };
}

async function open(page, context, baseURL) {
  await blockExternalRequests(page, context, baseURL, new URL(baseURL).pathname);
  await page.goto(baseURL);
  await expect(source(page)).toBeVisible();
  await page.getByLabel('Import project files').setInputFiles(Object.entries(start)
    .map(([name, content]) => ({ name, mimeType: 'text/plain', buffer: Buffer.from(content) })));
  await expect(source(page)).toHaveValue(start[ROOT]);
  await expect(visual(page)).toContainText('Root alpha text.');
}

for (const seed of SEEDS) {
  test(`undo and redo give back the text of every step, with seed ${seed}`, async ({ page, context, baseURL }) => {
    test.setTimeout(OPS * 1500);
    await open(page, context, baseURL);
    const log = [];
    try {
      const { count, crossed } = await run(page, seed, log);
      const total = Object.values(count).reduce((sum, n) => sum + n, 0);
      console.log(`seed ${seed}: ${total} steps ${JSON.stringify({ ...count, crossed })}`);
      expect(total).toBeGreaterThan(OPS / 2);
      expect(count.undo).toBeGreaterThan(OPS / 10);
      expect(count.redo).toBeGreaterThan(OPS / 40);
    } catch (error) {
      error.message = `Seed ${seed}, after:\n${log.join('\n')}\n\n${error.message}`;
      throw error;
    }
  });
}

const show = async (page, path, text) => {
  await item(page, path).click();
  await expect(source(page)).toHaveValue(text);
};
const margins = async (page, name) => { await openLayout(page); await choose(page, 'Margins', name); };
const undo = page => page.keyboard.press('ControlOrMeta+z');
const link = async page => {
  await page.getByRole('tab', { name: 'Insert', exact: true }).click();
  page.once('dialog', dialog => dialog.accept('https://example.org/'));
  await button(page, 'Link').click();
  await expect(source(page)).toHaveValue(/\\href/);
};

test('typing in the root file can be undone after a chapter set the margins too', async ({ page, context, baseURL }) => {
  await open(page, context, baseURL);
  await put(page, 0, 0, true);
  await page.keyboard.type(' typed');
  await margins(page, 'Moderate');
  await show(page, 'one.tex', start['one.tex']);
  await margins(page, 'Narrow');
  await show(page, ROOT, /typed/);
  await undo(page);
  await undo(page);
  await expect(source(page)).not.toHaveValue(/typed/);
  await expect(source(page)).toHaveValue(/0\.5in/);
});

test('a link in the root file can be undone after a chapter needed another package', async ({ page, context, baseURL }) => {
  await open(page, context, baseURL);
  await put(page, 0, 0, false);
  await link(page);
  await show(page, 'one.tex', start['one.tex']);
  await put(page, 0, 0, true);
  await page.getByRole('tab', { name: 'Home', exact: true }).click();
  await button(page, 'Justify').click();
  await show(page, ROOT, /ragged2e/);
  await undo(page);
  await expect(source(page)).not.toHaveValue(/\\href/);
  await expect(source(page)).toHaveValue(/ragged2e/);
});

test('one press undoes a step when the page was drawn again after it', async ({ page, context, baseURL }) => {
  await open(page, context, baseURL);
  await show(page, 'one.tex', start['one.tex']);
  await put(page, 0, 0, false);
  await link(page);
  // An empty paragraph is not in the source, so it is gone when the file is opened again.
  await put(page, 1, 9, true);
  await page.keyboard.press('End');
  await page.keyboard.press('Enter');
  const text = await source(page).inputValue();
  await show(page, 'two.tex', start['two.tex']);
  await show(page, 'one.tex', text);
  await undo(page);
  await expect(source(page)).not.toHaveValue(/\\href/);
});

test('one press undoes a heading after an indent that changed nothing', async ({ page, context, baseURL }) => {
  await open(page, context, baseURL);
  await show(page, 'one.tex', start['one.tex']);
  await put(page, 0, 0, true);
  await page.getByRole('tab', { name: 'Home', exact: true }).click();
  await button(page, 'Bullet List').click();
  await button(page, 'Heading Styles').click();
  await page.getByRole('menuitem').nth(1).click();
  await expect(source(page)).toHaveValue(/section/);
  await button(page, 'Bullet List').click();
  await expect(source(page)).not.toHaveValue(/itemize/);
  await openLayout(page);
  await page.getByLabel('Indent left (in)', { exact: true }).fill('0');
  await page.keyboard.press('Enter');
  await visual(page).focus();
  await undo(page);
  await expect(source(page)).toHaveValue(/itemize/);
});

test('one press undoes typing when the margins set after it were replaced from another file', async ({ page, context, baseURL }) => {
  await open(page, context, baseURL);
  await show(page, 'one.tex', start['one.tex']);
  await put(page, 0, 0, true);
  await page.keyboard.type(' typed');
  await margins(page, 'Narrow');
  await show(page, 'two.tex', start['two.tex']);
  await margins(page, 'Wide');
  await show(page, 'one.tex', /typed/);
  await undo(page);
  await expect(source(page)).not.toHaveValue(/typed/);
});
