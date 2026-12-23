import { test, expect } from '@playwright/test';
import { writeFile } from 'node:fs/promises';
import { blockExternalRequests } from '../../support/documentJourney.js';

const doc = (body) => `\\documentclass{article}\n\\begin{document}\n${body}\n\\end{document}`;
const editor = (page) => page.locator('.latex-render-visual-editor');
const source = (page) => page.getByRole('textbox', { name: 'LaTeX source' });
const button = (page, name) => page.getByRole('button', { name, exact: true });
const ribbon = (page, name) => page.getByRole('tab', { name, exact: true });
const inSource = (text) => new RegExp(text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'));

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

async function seed(page, body) {
  await source(page).fill(doc(body));
  await expect(editor(page)).toContainText('Format sample');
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
  const body = Buffer.from(JSON.stringify(blockedRequests.get(page) || [], null, 2));
  await testInfo.attach('blocked-requests', { body, contentType: 'application/json' });
  await writeFile(testInfo.outputPath('blocked-requests.json'), body);
});

for (const [name, command, css, style] of [
  ['Bold', 'textbf', 'font-weight', '700'],
  ['Italic', 'textit', 'font-style', 'italic'],
  ['Underline', 'underline', 'text-decoration-line', 'underline'],
]) {
  test(`${name} formats the selection, survives a rebuild, and toggles off`, async ({ page }) => {
    await seed(page, 'Format sample\n\nLeave this alone.');
    await selectText(page, 'Format sample');
    await button(page, name).click();
    const mark = () => editor(page).locator('b, strong, i, em, u, span[style]').filter({ hasText: 'Format sample' }).last();
    await expect(mark()).toHaveCSS(css, style);
    await expect(source(page)).toHaveValue(inSource(`\\${command}{Format sample}`));
    await rebuildVisual(page);
    await expect(mark()).toHaveCSS(css, style);
    await selectText(page, 'Format sample');
    await button(page, name).click();
    await expect(source(page)).not.toHaveValue(inSource(`\\${command}{`));
    await expect(editor(page)).toContainText('Leave this alone.');
  });
}

for (const [name, mode, env] of [
  ['Align Left', 'left', 'flushleft'], ['Align Center', 'center', 'center'],
  ['Align Right', 'right', 'flushright'], ['Justify', 'justify', 'justify'],
]) {
  test(`${name} styles only the selected paragraph and survives a rebuild`, async ({ page }) => {
    await seed(page, name === 'Justify' ? '\\begin{center}\nFormat sample\n\\end{center}\n\nLeave this alone.' : 'Format sample\n\nLeave this alone.');
    await selectText(page, 'Format sample');
    await button(page, name).click();
    const block = () => editor(page).getByText('Format sample', { exact: true });
    await expect(block()).toHaveCSS('text-align', mode);
    await expect(editor(page).getByText('Leave this alone.', { exact: true })).toHaveCSS('text-align', 'justify');
    await expect(source(page)).toHaveValue(inSource(`\\begin{${env}}`));
    await rebuildVisual(page);
    await expect(block()).toHaveCSS('text-align', mode);
  });
}

for (const [label, tag, command] of [
  ['Title', 'h1', 'section'], ['Heading 1', 'h1', 'section'], ['Heading 2', 'h2', 'subsection'],
  ['Heading 3', 'h3', 'subsubsection'], ['Heading 4', 'h4', 'paragraph'],
]) {
  test(`Heading Styles: ${label} and Normal round-trip without affecting another paragraph`, async ({ page }) => {
    await seed(page, 'Format sample\n\nLeave this alone.');
    await selectText(page, 'Format sample');
    await button(page, 'Heading Styles').click();
    await page.getByRole('menuitem', { name: new RegExp(`^${label} `) }).click();
    await expect(editor(page).locator(tag)).toHaveText('Format sample');
    await expect(source(page)).toHaveValue(inSource(`\\${command}{Format sample}`));
    await rebuildVisual(page);
    await expect(editor(page).locator(tag)).toHaveText('Format sample');
    await expect(editor(page).getByText('Leave this alone.', { exact: true })).toBeVisible();
    await selectText(page, 'Format sample');
    await button(page, 'Heading Styles').click();
    await page.getByRole('menuitem', { name: /^Normal / }).click();
    await expect(editor(page).locator('p').filter({ hasText: 'Format sample' })).toBeVisible();
    await expect(source(page)).not.toHaveValue(inSource(`\\${command}{`));
  });
}

for (const [name, tag, env, marker] of [
  ['Bullet List', 'ul', 'itemize', 'disc'], ['Numbered List', 'ol', 'enumerate', 'decimal'],
]) {
  test(`${name} creates visible markers and LaTeX list items`, async ({ page }) => {
    await seed(page, 'Format sample\n\nLeave this alone.');
    await selectText(page, 'Format sample');
    await button(page, name).click();
    const item = () => editor(page).locator(`${tag} > li`);
    await expect(item()).toHaveText('Format sample');
    await expect(item()).toHaveCSS('list-style-type', marker);
    await expect(source(page)).toHaveValue(inSource(`\\begin{${env}}\n  \\item Format sample`));
    await rebuildVisual(page);
    await expect(item()).toHaveText('Format sample');
    await selectText(page, 'Format sample');
    await button(page, name).click();
    await expect(source(page)).not.toHaveValue(inSource(`\\begin{${env}}`));
  });
}

test('Tab, Shift+Tab and both indent buttons work on source-loaded prose', async ({ page }) => {
  await seed(page, 'Format sample\n\nLeave this alone.');
  await selectText(page, 'Format sample');
  const block = () => editor(page).getByText('Format sample', { exact: true });
  await page.keyboard.press('Tab');
  await expect(block()).toHaveCSS('margin-left', '24px');
  await expect(source(page)).toHaveValue(inSource(String.raw`\leftskip=18pt`));
  await expect(editor(page)).toBeFocused();
  await rebuildVisual(page);
  await expect(block()).toHaveCSS('margin-left', '24px');
  await selectText(page, 'Format sample');
  await page.keyboard.press('Shift+Tab');
  await expect(block()).toHaveCSS('margin-left', '0px');
  await expect(source(page)).not.toHaveValue(inSource(String.raw`\leftskip`));
  await button(page, 'Increase Indent').click();
  await expect(block()).toHaveCSS('margin-left', '24px');
  await button(page, 'Decrease Indent').click();
  await expect(block()).toHaveCSS('margin-left', '0px');
  await expect(editor(page).getByText('Leave this alone.', { exact: true })).toHaveCSS('margin-left', '0px');
});

test('Tab adds and removes extra indentation from a quote', async ({ page }) => {
  await seed(page, String.raw`\begin{quote}Format sample\end{quote}`);
  await selectText(page, 'Format sample');
  const quote = editor(page).locator('blockquote');
  const base = await quote.evaluate(el => el.getBoundingClientRect().left + parseFloat(getComputedStyle(el).paddingLeft));
  await page.keyboard.press('Tab');
  await expect(quote).toHaveCSS('margin-left', '24px');
  expect(await quote.evaluate(el => el.getBoundingClientRect().left + parseFloat(getComputedStyle(el).paddingLeft))).toBeCloseTo(base + 24);
  await page.keyboard.press('Shift+Tab');
  await expect(quote).toHaveCSS('margin-left', '0px');
  expect(await quote.evaluate(el => el.getBoundingClientRect().left + parseFloat(getComputedStyle(el).paddingLeft))).toBeCloseTo(base);
  await expect(source(page)).not.toHaveValue(inSource(String.raw`\leftskip`));
});

test('Tab indentation on a list item persists across view rebuilds', async ({ page }) => {
  await seed(page, String.raw`\begin{itemize}
\item Format sample
\item Leave this alone.
\end{itemize}`);
  await selectText(page, 'Format sample');
  await page.keyboard.press('Tab');
  await expect(source(page)).toHaveValue(inSource(String.raw`\leftskip=18pt`));
  await rebuildVisual(page);
  const item = editor(page).locator('li').filter({ hasText: 'Format sample' });
  await expect(item).toHaveCount(1);
  await expect(item).toHaveCSS('margin-left', '24px');
  await selectText(page, 'Format sample');
  await page.keyboard.press('Shift+Tab');
  await expect(source(page)).not.toHaveValue(inSource(String.raw`\leftskip`));
  await expect(editor(page).locator('li')).toHaveCount(2);
});

test('Font family switches between Sans, Monospace and Serif on the selected text', async ({ page }) => {
  await seed(page, 'Format sample\n\nLeave this alone.');
  const family = page.getByRole('combobox', { name: 'Family' });
  for (const [choice, css, command] of [['sans', 'sans-serif', 'textsf'], ['mono', 'monospace', 'texttt'], ['serif', 'serif', 'textrm']]) {
    await selectText(page, 'Format sample');
    await family.selectOption(choice);
    const text = () => editor(page).getByText('Format sample', { exact: true });
    await expect(text()).toHaveCSS('font-family', new RegExp(`(?:^|, )${css}$`));
    await expect(source(page)).toHaveValue(inSource(`\\${command}{Format sample}`));
    await rebuildVisual(page);
    await expect(text()).toHaveCSS('font-family', new RegExp(`(?:^|, )${css}$`));
  }
});

test('Font size input, increase and decrease apply to the same selection', async ({ page }) => {
  await seed(page, 'Format sample\n\nLeave this alone.');
  await selectText(page, 'Format sample');
  const size = page.getByRole('spinbutton', { name: 'Font size in pixels' });
  await size.fill('24');
  await size.press('Enter');
  const text = () => editor(page).getByText('Format sample', { exact: true });
  await expect(text()).toHaveCSS('font-size', '24px');
  await button(page, 'Increase font size (1px)').click();
  await expect(text()).toHaveCSS('font-size', '25px');
  await button(page, 'Decrease font size (1px)').click();
  await expect(text()).toHaveCSS('font-size', '24px');
  await expect(source(page)).toHaveValue(inSource(String.raw`\fontsize{18pt}{21.6pt}`));
  expect((await source(page).inputValue()).match(/\\fontsize/g)).toHaveLength(1);
  await rebuildVisual(page);
  await expect(text()).toHaveCSS('font-size', '24px');
});

test('Undo and Redo synchronize formatting with LaTeX', async ({ page }) => {
  await seed(page, 'Format sample');
  await selectText(page, 'Format sample');
  await button(page, 'Bold').click();
  await expect(source(page)).toHaveValue(/\\textbf\{\s*Format sample\s*\}/);
  await button(page, 'Undo').click();
  await expect(editor(page).locator('b,strong')).toHaveCount(0);
  await expect(source(page)).not.toHaveValue(inSource(String.raw`\textbf`));
  await button(page, 'Redo').click();
  await expect(editor(page).locator('b,strong')).toHaveText('Format sample');
  await expect(source(page)).toHaveValue(/\\textbf\{\s*Format sample\s*\}/);
});

test('Split to Visual preserves the live undo history', async ({ page }) => {
  await seed(page, 'Format sample');
  await selectText(page, 'Format sample');
  await button(page, 'Bold').click();
  await expect(source(page)).toHaveValue(/\\textbf/);
  await button(page, 'Visual').click();
  await expect(editor(page).locator('b,strong')).toContainText('Format sample');
  await button(page, 'Undo').click();
  await expect(editor(page).locator('b,strong')).toHaveCount(0);
  await button(page, 'Split').click();
  await expect(source(page)).not.toHaveValue(/\\textbf/);
});

test('Home inline code, Ribbon collapse and View zoom controls work', async ({ page }) => {
  await seed(page, 'Format sample');
  await selectText(page, 'Format sample');
  await button(page, 'Inline Code').click();
  await expect(editor(page).locator('.texure-inline-code')).toHaveText('Format sample');
  await expect(source(page)).toHaveValue(inSource(String.raw`\texttt{Format sample}`));
  await rebuildVisual(page);
  await expect(editor(page).locator('.texure-inline-code')).toHaveText('Format sample');
  const text = await source(page).inputValue();
  await button(page, 'Collapse Ribbon').click();
  await expect(page.getByRole('tabpanel')).toHaveCount(0);
  await button(page, 'Expand Ribbon').click();
  await expect(page.getByRole('tabpanel', { name: 'Home' })).toBeVisible();
  await ribbon(page, 'View').click();
  const view = page.getByRole('tabpanel', { name: 'View' });
  await view.getByRole('button', { name: 'Zoom In' }).click();
  await expect(editor(page)).toHaveCSS('transform', 'matrix(1.1, 0, 0, 1.1, 0, 0)');
  await view.getByRole('button', { name: 'Zoom Out' }).click();
  await view.getByRole('button', { name: 'Zoom Out' }).click();
  await expect(editor(page)).toHaveCSS('transform', 'matrix(0.9, 0, 0, 0.9, 0, 0)');
  await view.getByRole('button', { name: 'Reset Zoom' }).click();
  await expect(editor(page)).toHaveCSS('transform', 'matrix(1, 0, 0, 1, 0, 0)');
  await ribbon(page, 'Home').click();
  await expect(page.getByRole('tabpanel', { name: 'Home' })).toBeVisible();
  await expect(source(page)).toHaveValue(text);
});

test('Tab indents freshly typed text and Shift+Tab can leave at zero indent', async ({ page }) => {
  await source(page).fill(doc(''));
  await editor(page).click();
  await page.keyboard.type('Fresh paragraph');
  await expect(source(page)).toHaveValue(/Fresh paragraph/);
  await page.keyboard.press('Tab');
  await expect(editor(page).locator('p').filter({ hasText: 'Fresh paragraph' })).toHaveCSS('margin-left', '24px');
  await expect(source(page)).toHaveValue(inSource(String.raw`\leftskip=18pt`));
  await page.keyboard.type(' continued');
  await expect(editor(page).locator('p').filter({ hasText: 'Fresh paragraph continued' })).toHaveCSS('margin-left', '24px');
  await page.keyboard.press('Shift+Tab');
  await expect(editor(page).locator('p').filter({ hasText: 'Fresh paragraph' })).toHaveCSS('margin-left', '0px');
  await expect(editor(page)).toBeFocused();
  await page.keyboard.press('Shift+Tab');
  await expect(editor(page)).not.toBeFocused();
});

test('keyboard selection and ribbon navigation apply Bold', async ({ page }) => {
  await seed(page, 'Format sample');
  await editor(page).getByText('Format sample', { exact: true }).click();
  await page.keyboard.press('Home');
  await page.keyboard.press('Shift+End');
  await expect.poll(() => page.evaluate(() => window.getSelection().toString())).toBe('Format sample');
  const bold = button(page, 'Bold');
  for (let i = 0; i < 25 && !(await bold.evaluate(el => el === document.activeElement)); i += 1) {
    await page.keyboard.press('Shift+Tab');
  }
  await expect(bold).toBeFocused();
  await page.keyboard.press('Space');
  await expect(editor(page).locator('b,strong')).toHaveText('Format sample');
  await expect(source(page)).toHaveValue(inSource(String.raw`\textbf{Format sample}`));
});

test('combined Bold and Italic preserve a partial selection through a rebuild', async ({ page }) => {
  await seed(page, 'Format sample\n\nLeave this alone.');
  await selectText(page, 'sample');
  await button(page, 'Bold').click();
  await selectText(page, 'sample');
  await button(page, 'Italic').click();
  await expect(source(page)).toHaveValue(/Format (?:\\textbf\{\\textit\{sample\}\}|\\textit\{\\textbf\{sample\}\})/);
  await rebuildVisual(page);
  const word = editor(page).getByText('sample', { exact: true });
  await expect(word).toHaveCSS('font-weight', '700');
  await expect(word).toHaveCSS('font-style', 'italic');
  await expect(editor(page).getByText('Leave this alone.', { exact: true })).toBeVisible();
});

test('alignment and list buttons apply at a collapsed caret', async ({ page }) => {
  await seed(page, 'Format sample\n\nLeave this alone.');
  await editor(page).getByText('Format sample', { exact: true }).click();
  await page.keyboard.press('End');
  await button(page, 'Align Right').click();
  await expect(editor(page).getByText('Format sample', { exact: true })).toHaveCSS('text-align', 'right');
  await button(page, 'Bullet List').click();
  await expect(editor(page).locator('ul > li')).toHaveText('Format sample');
  await expect(source(page)).toHaveValue(/\\begin\{itemize\}/);
  await expect(source(page)).toHaveValue(/Leave this alone\./);
});

test('narrow ribbon can scroll to and use the indentation controls', async ({ page }) => {
  await page.setViewportSize({ width: 900, height: 900 });
  await seed(page, 'Format sample\n\nLeave this alone.');
  await selectText(page, 'Format sample');
  await button(page, 'Increase Indent').click();
  await expect(editor(page).getByText('Format sample', { exact: true })).toHaveCSS('margin-left', '24px');
  await expect(source(page)).toHaveValue(inSource(String.raw`\leftskip=18pt`));
});

test('Tab and Shift+Tab indent all selected paragraphs without changing an unselected paragraph', async ({ page }) => {
  await seed(page, 'Format sample\n\nSecond paragraph\n\nLeave this alone.');
  await editor(page).getByText('Format sample', { exact: true }).click();
  await page.keyboard.press('Home');
  for (let i = 0; i < 'Format sample'.length; i += 1) await page.keyboard.press('Shift+ArrowRight');
  await page.keyboard.press('Shift+ArrowRight');
  for (let i = 0; i < 'Second paragraph'.length; i += 1) await page.keyboard.press('Shift+ArrowRight');
  const first = () => editor(page).getByText('Format sample', { exact: true });
  const second = () => editor(page).getByText('Second paragraph', { exact: true });
  const third = () => editor(page).getByText('Leave this alone.', { exact: true });
  await expect.poll(() => page.evaluate(() => window.getSelection().toString())).toContain('Second paragraph');
  await expect.poll(() => page.evaluate(() => window.getSelection().toString())).not.toContain('Leave this alone.');
  await page.keyboard.press('Tab');
  await expect(first()).toHaveCSS('margin-left', '24px');
  await expect(second()).toHaveCSS('margin-left', '24px');
  await expect(third()).toHaveCSS('margin-left', '0px');
  await page.keyboard.press('Shift+Tab');
  await expect(first()).toHaveCSS('margin-left', '0px');
  await expect(second()).toHaveCSS('margin-left', '0px');
  await expect(source(page)).not.toHaveValue(inSource(String.raw`\leftskip`));
});

test('multi-paragraph Tab excludes the block where a selection ends at its start', async ({ page }) => {
  await seed(page, 'Format sample\n\nSecond paragraph\n\nLeave this alone.');
  await editor(page).evaluate((root) => {
    const ps = root.querySelectorAll('p');
    root.focus();
    window.getSelection().setBaseAndExtent(ps[0].firstChild, 0, ps[2].firstChild, 0);
  });
  await page.keyboard.press('Tab');
  await expect(editor(page).getByText('Format sample', { exact: true })).toHaveCSS('margin-left', '24px');
  await expect(editor(page).getByText('Second paragraph', { exact: true })).toHaveCSS('margin-left', '24px');
  await expect(editor(page).getByText('Leave this alone.', { exact: true })).toHaveCSS('margin-left', '0px');
});

for (const backward of [false, true]) {
  test(`Tab indents the selected paragraph when the ${backward ? 'backward' : 'forward'} anchor is at a neighboring boundary`, async ({ page }) => {
    await seed(page, 'Format sample\n\nSecond paragraph\n\nLeave this alone.');
    await editor(page).evaluate((root, reverse) => {
      const ps = root.querySelectorAll('p');
      root.focus();
      const first = ps[0].firstChild;
      const second = ps[1].firstChild;
      const third = ps[2].firstChild;
      if (reverse) window.getSelection().setBaseAndExtent(third, 0, second, 3);
      else window.getSelection().setBaseAndExtent(first, first.length, second, 3);
    }, backward);
    await page.keyboard.press('Tab');
    await expect(editor(page).getByText('Format sample', { exact: true })).toHaveCSS('margin-left', '0px');
    await expect(editor(page).getByText('Second paragraph', { exact: true })).toHaveCSS('margin-left', '24px');
    await expect(editor(page).getByText('Leave this alone.', { exact: true })).toHaveCSS('margin-left', '0px');
  });
}

test('Tab inside an already indented multi-paragraph block preserves content across view rebuild', async ({ page }) => {
  await seed(page, String.raw`{\leftskip=24pt\relax
Format sample

Second paragraph
\par}

Leave this alone.`);
  const first = () => editor(page).getByText('Format sample', { exact: true });
  await first().click();
  await page.keyboard.press('End');
  await page.keyboard.press('Tab');
  // The nested indent adds to the outer 24pt in TeX; an absolute \leftskip=18pt would pull it back to 18pt.
  await expect(source(page)).toHaveValue(/\{\\leftskip=24pt\\relax\s*\{\\advance\\leftskip by 18pt\\relax\s*Format sample\s*\\par\}\s*Second paragraph\s*\\par\}/);
  const latex = await source(page).inputValue();
  await rebuildVisual(page);
  await expect(source(page)).toHaveValue(latex);
  await expect(first()).toHaveCSS('margin-left', '24px');
  await expect(first()).toHaveText('Format sample');
  await expect(editor(page).getByText('Second paragraph', { exact: true })).toBeVisible();
  await expect(editor(page).getByText('Leave this alone.', { exact: true })).toBeVisible();
  await expect(editor(page)).not.toContainText(String.raw`\leftskip`);
  await expect(editor(page)).not.toContainText('__PROTECTED_BLOCK_');
  await expect(source(page)).toHaveValue(/Format sample/);
});
