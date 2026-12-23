import { test, expect } from '@playwright/test';
import { writeFile } from 'node:fs/promises';
import { blockExternalRequests } from '../../support/documentJourney.js';

const doc = (body) => `\\documentclass{article}\n\\begin{document}\n${body}\n\\end{document}`;
const editor = (page) => page.locator('.latex-render-visual-editor');
const source = (page) => page.getByRole('textbox', { name: 'LaTeX source' });
const button = (page, name) => page.getByRole('button', { name, exact: true });
const TAIL = 'Leave this alone.\n\nKeep \\textbf{this bold} and $a+b$ intact.';

async function seed(page, body) {
  await source(page).fill(doc(body));
  await expect(editor(page)).toContainText('Leave this alone.');
}

async function selectText(page, text) {
  await editor(page).evaluate((root, value) => {
    root.focus();
    const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
    while (walker.nextNode()) {
      const node = walker.currentNode;
      const start = node.data.indexOf(value);
      if (start < 0) continue;
      window.getSelection().setBaseAndExtent(node, start, node, start + value.length);
      return;
    }
    throw new Error(`Could not select ${value}`);
  }, text);
  await editor(page).dispatchEvent('mouseup');
}

async function rebuildVisual(page) {
  await button(page, 'Source').click();
  await expect(editor(page)).toHaveCount(0);
  await button(page, 'Split').click();
  await expect(editor(page)).toBeVisible();
}

// Rendered weight of each word in the heading, from the text node's own parent so CSS inheritance is included.
const headingWeights = (page, tag, words) => editor(page).locator(tag).first().evaluate((heading, list) => {
  const out = {};
  const walker = document.createTreeWalker(heading, NodeFilter.SHOW_TEXT);
  while (walker.nextNode()) {
    const node = walker.currentNode;
    for (const w of list) {
      if (new RegExp(`(^|\\s)${w}(\\s|$)`).test(node.data)) out[w] = Number(getComputedStyle(node.parentElement).fontWeight);
    }
  }
  return out;
}, words);

const bodyOf = (value) => value.slice(value.indexOf('\\begin{document}') + '\\begin{document}'.length, value.lastIndexOf('\\end{document}')).trim();

async function expectRestPreserved(page) {
  const value = await source(page).inputValue();
  for (const marker of [/\\documentclass\{/g, /\\begin\{document\}/g, /\\end\{document\}/g]) expect(value.match(marker)).toHaveLength(1);
  expect(value).toMatch(/Leave this alone\.\n\nKeep \\textbf\{this bold\} and \$a\+b\$ intact\.\n+\\end\{document\}/);
  expect(value).not.toMatch(/__PROTECTED_BLOCK_|\\textbf\{\s*\}/);
  await expect(editor(page).getByText('this bold', { exact: true })).toHaveCSS('font-weight', '700');
  await expect(editor(page).locator('.math-inline')).toHaveCount(1);
}

const blockedRequests = new WeakMap();
test.use({ viewport: { width: 1920, height: 900 } });
test.beforeEach(async ({ page, context, baseURL }, testInfo) => {
  blockedRequests.set(page, await blockExternalRequests(page, context, baseURL));
  await page.goto(new URL('?mode=document', baseURL).href);
  await expect(page).toHaveTitle('Modern LaTex');
  await expect(button(page, 'File menu')).toBeVisible();
  await expect(button(page, 'Split')).toBeVisible();
  await expect(source(page)).toHaveValue(/Rich Text and Math Demo/);
  await expect(editor(page)).toBeVisible();
  await page.screenshot({ path: testInfo.outputPath('before.png'), fullPage: true });
});
test.afterEach(async ({ page }, testInfo) => {
  await page.screenshot({ path: testInfo.outputPath('after.png'), fullPage: true });
  await writeFile(testInfo.outputPath('source.tex'), await source(page).inputValue().catch(() => ''));
  const body = Buffer.from(JSON.stringify(blockedRequests.get(page) || [], null, 2));
  await testInfo.attach('blocked-requests', { body, contentType: 'application/json' });
  await writeFile(testInfo.outputPath('blocked-requests.json'), body);
});

const blockHtml = (page, tag) => editor(page).locator(tag).first().evaluate((el) => el.outerHTML);

const classify = (weights) => Object.fromEntries(Object.entries(weights).map(([w, v]) => [w, v >= 600 ? 'bold' : 'normal']));

for (const [cmd, tag] of [['section', 'h1'], ['subsection', 'h2']]) {
  for (const c of [
    {
      // Dropping the redundant \textbf alone would leave the word heading-bold, so it must be reset with \textmd.
      name: 'an explicitly bold word',
      heading: `\\${cmd}{Head \\textbf{Bold} word}`,
      select: 'Bold',
      expected: `\\${cmd}{Head \\textmd{Bold} word}`,
    },
    {
      name: 'the last word of a bold run',
      heading: `\\${cmd}{Head \\textbf{Bold word}}`,
      select: 'word',
    },
    {
      name: 'a plain word',
      heading: `\\${cmd}{Head Bold word}`,
      select: 'Bold',
      expected: `\\${cmd}{Head \\textmd{Bold} word}`,
    },
  ]) {
    test(`Bold off ${c.name} in \\${cmd} makes only the selected word normal and survives a rebuild`, async ({ page }, testInfo) => {
      const words = ['Head', 'Bold', 'word'];
      const want = Object.fromEntries(words.map((w) => [w, w === c.select ? 'normal' : 'bold']));
      await seed(page, `${c.heading}\n\n${TAIL}`);
      await expect(editor(page).locator(tag)).toHaveText(/Head\s+Bold\s+word/);
      await selectText(page, c.select);
      await button(page, 'Bold').click();
      await page.screenshot({ path: testInfo.outputPath('toggled.png'), fullPage: true });
      await writeFile(testInfo.outputPath('toggled-dom.html'), await blockHtml(page, tag));
      const before = await headingWeights(page, tag, words);
      await writeFile(testInfo.outputPath('toggled-weights.json'), JSON.stringify(before));
      expect(before[c.select]).toBe(400);
      expect(classify(before)).toEqual(want);

      await expect.poll(async () => latexWeightOf(bodyOf(await source(page).inputValue()).split('\n\n')[0], c.select)).toBe('normal');
      const serialized = await source(page).inputValue();
      const first = bodyOf(serialized).split('\n\n')[0];
      if (c.expected) expect(first).toBe(c.expected);
      expect(first.replace(new RegExp(`\\\\(?:text(?:bf|md)|${cmd})\\{|\\}`, 'g'), '').replace(/\s+/g, ' ').trim()).toBe('Head Bold word');
      expect(Object.fromEntries(words.map((w) => [w, latexWeightOf(first, w)]))).toEqual(want);
      await expectRestPreserved(page);

      await rebuildVisual(page);
      await page.screenshot({ path: testInfo.outputPath('rebuilt.png'), fullPage: true });
      const after = await headingWeights(page, tag, words);
      await writeFile(testInfo.outputPath('rebuilt-dom.html'), await blockHtml(page, tag));
      await writeFile(testInfo.outputPath('rebuilt-weights.json'), JSON.stringify(after));
      await expect(editor(page).locator(tag)).toHaveText(/Head\s+Bold\s+word/);
      await expect(source(page)).toHaveValue(serialized);
      expect(after[c.select]).toBe(400);
      expect(classify(after)).toEqual(want);
      await expectRestPreserved(page);
    });
  }
}

// Weight LaTeX gives `word` in `src`: the innermost enclosing weight command wins, and headings are bold.
function latexWeightOf(src, word) {
  const at = src.indexOf(word);
  const stack = [];
  for (let i = 0; i < at; i++) {
    const m = /^\\([a-z]+)\{/.exec(src.slice(i));
    if (m) { stack.push(m[1]); i += m[0].length - 1; } else if (src[i] === '{') stack.push(''); else if (src[i] === '}') stack.pop();
  }
  const weights = { textbf: 'bold', textmd: 'normal', section: 'bold', subsection: 'bold' };
  return stack.reverse().map((c) => weights[c]).find(Boolean) || 'normal';
}

for (const [label, tag, block] of [
  ['a bold paragraph', 'p', '\\textbf{Head Bold word}'],
  ['nested bold in a paragraph', 'p', '\\textbf{Head \\textbf{Bold} word}'],
  ['nested bold in \\section', 'h1', '\\section{\\textbf{Head \\textbf{Bold} word}}'],
  ['nested bold in \\subsection', 'h2', '\\subsection{\\textbf{Head \\textbf{Bold} word}}'],
]) test(`Bold off one word inside ${label} makes it normal, keeps its neighbours bold and survives a rebuild`, async ({ page }, testInfo) => {
  await seed(page, `${block}\n\n${TAIL}`);
  await selectText(page, 'Bold');
  await button(page, 'Bold').click();
  // A <b> inside a heading renders `bolder` (900), so compare bold versus normal rather than exact weights.
  const weights = { Head: 'bold', Bold: 'normal', word: 'bold' };
  const visible = async () => classify(await headingWeights(page, tag, Object.keys(weights)));
  await writeFile(testInfo.outputPath('toggled-dom.html'), await blockHtml(page, tag));
  const toggled = await visible();
  await writeFile(testInfo.outputPath('toggled-weights.json'), JSON.stringify(toggled));
  expect(toggled).toEqual(weights);
  expect((await headingWeights(page, tag, ['Bold'])).Bold).toBe(400);
  const value = await source(page).inputValue();
  const first = bodyOf(value).split('\n\n')[0];
  expect(first.replace(/\\(?:text(?:bf|md)|section|subsection)\{|\}/g, '').replace(/\s+/g, ' ').trim()).toBe('Head Bold word');
  expect({ Head: latexWeightOf(first, 'Head'), Bold: latexWeightOf(first, 'Bold'), word: latexWeightOf(first, 'word') })
    .toEqual(weights);
  await expectRestPreserved(page);
  await rebuildVisual(page);
  await writeFile(testInfo.outputPath('rebuilt-dom.html'), await blockHtml(page, tag));
  const rebuilt = await visible();
  await writeFile(testInfo.outputPath('rebuilt-weights.json'), JSON.stringify(rebuilt));
  expect(rebuilt).toEqual(weights);
  await expect(source(page)).toHaveValue(value);
  await expectRestPreserved(page);
});

const styles = (page, tag, words) => editor(page).locator(tag).first().evaluate((el, list) => {
  const out = {};
  const walker = document.createTreeWalker(el, NodeFilter.SHOW_TEXT);
  while (walker.nextNode()) {
    const node = walker.currentNode;
    for (const w of list) if (new RegExp(`(^|\\s)${w}(\\s|$)`).test(node.data)) out[w] = getComputedStyle(node.parentElement).fontStyle;
  }
  return out;
}, words);

// Article \paragraph is bold and upright, so the editor's h4 is upright and italic is only what the user applies.
for (const c of [
  { name: 'off an explicitly italic word', heading: '\\paragraph{Head \\textit{Ital} word}', expected: '\\paragraph{Head Ital word}', italic: 'normal' },
  { name: 'on a plain word', heading: '\\paragraph{Head Ital word}', expected: '\\paragraph{Head \\textit{Ital} word}', italic: 'italic' },
]) test(`Italic ${c.name} in \\paragraph changes only that word and survives a rebuild`, async ({ page }, testInfo) => {
  const words = ['Head', 'Ital', 'word'];
  const want = { Head: 'normal', Ital: c.italic, word: 'normal' };
  await seed(page, `${c.heading}\n\n${TAIL}`);
  await expect(editor(page).locator('h4')).toHaveText(/Head\s+Ital\s+word/);
  await selectText(page, 'Ital');
  await button(page, 'Italic').click();
  await writeFile(testInfo.outputPath('toggled-dom.html'), await blockHtml(page, 'h4'));
  const toggled = await styles(page, 'h4', words);
  await writeFile(testInfo.outputPath('toggled-styles.json'), JSON.stringify(toggled));
  expect(toggled).toEqual(want);
  await expect.poll(async () => bodyOf(await source(page).inputValue()).split('\n\n')[0]).toBe(c.expected);
  const serialized = await source(page).inputValue();
  await expectRestPreserved(page);

  await rebuildVisual(page);
  await writeFile(testInfo.outputPath('rebuilt-dom.html'), await blockHtml(page, 'h4'));
  const rebuilt = await styles(page, 'h4', words);
  await writeFile(testInfo.outputPath('rebuilt-styles.json'), JSON.stringify(rebuilt));
  expect(rebuilt).toEqual(want);
  expect(await headingWeights(page, 'h4', words)).toEqual({ Head: 700, Ital: 700, word: 700 });
  await expect(source(page)).toHaveValue(serialized);
  await expectRestPreserved(page);
});
