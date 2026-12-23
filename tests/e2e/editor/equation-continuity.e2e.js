import { test, expect } from '@playwright/test';
import { writeFile } from 'node:fs/promises';
import { blockExternalRequests } from '../../support/documentJourney.js';
import { MATH_GROUPS } from '../../../src/constants/math.js';

const FONT_CSS = 'https://fonts.googleapis.com/css2?family=Source+Code+Pro:ital,wght@0,400;0,700;1,400;1,700&family=Source+Serif+Pro:ital,wght@0,400;0,700;1,400;1,700&display=swap';
const doc = (body) => `\\documentclass{article}\n\\begin{document}\n${body}\n\\end{document}`;
const editor = (page) => page.locator('.latex-render-visual-editor[contenteditable="true"]');
const source = (page) => page.getByRole('textbox', { name: 'LaTeX source' });
const button = (page, name) => page.getByRole('button', { name, exact: true });
const ribbonTab = (page, name) => page.getByRole('tab', { name, exact: true });
const equationPanel = (page) => page.getByRole('tabpanel', { name: 'Equation' });
const groupSelect = (page) => equationPanel(page).getByLabel('Group');
const symbol = (page, name) => equationPanel(page).getByRole('button', { name, exact: true });
const count = (haystack, needle) => haystack.split(needle).length - 1;

const symbolName = (sym) => sym.desc || sym.cmd || sym.label || sym.char;
const groupOrder = Object.keys(MATH_GROUPS);

async function seed(page, body, marker) {
  await source(page).fill(doc(body));
  await expect(editor(page)).toContainText(marker);
}

async function rebuildVisual(page) {
  await button(page, 'Source').click();
  await expect(editor(page)).toHaveCount(0);
  await button(page, 'Split').click();
  await expect(editor(page)).toBeVisible();
}

async function caretAfter(page, text) {
  await editor(page).evaluate((root, value) => {
    root.focus();
    const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
    while (walker.nextNode()) {
      const node = walker.currentNode;
      const at = node.data.indexOf(value);
      if (at < 0) continue;
      window.getSelection().collapse(node, at + value.length);
      return;
    }
    throw new Error(`Text not found: ${value}`);
  }, text);
}

const selectionOf = (field) => field.evaluate((el) => [el.selectionStart, el.selectionEnd]);

// Focusing the select first reproduces the real blur of the equation field onto the palette.
async function switchGroup(page, field, key, expectedValue) {
  await groupSelect(page).focus();
  await groupSelect(page).selectOption(key);
  await expect(groupSelect(page)).toHaveValue(key);
  await expect(symbol(page, symbolName(MATH_GROUPS[key].symbols[0]))).toBeVisible();
  await expect(ribbonTab(page, 'Equation')).toHaveAttribute('aria-selected', 'true');
  await expect(field).toBeVisible();
  await expect(field).toBeFocused();
  await expect(field).toHaveValue(expectedValue);
}

async function expectCommitted(page, kind, latex) {
  await expect(ribbonTab(page, 'Equation')).toHaveCount(0);
  await expect(equationPanel(page)).toHaveCount(0);
  await expect(editor(page).locator(`${kind} textarea, ${kind} input`)).toHaveCount(0);
  await expect(editor(page).locator(`${kind} .katex`).first()).toBeVisible();
  await expect(editor(page).locator(`${kind} .katex-error`)).toHaveCount(0);
  const stored = await editor(page).locator(kind).evaluateAll((els) => els.map((el) => decodeURIComponent(el.getAttribute('data-latex') || '')));
  expect(stored.map((s) => s.trim())).toContain(latex.trim());
}

async function expectSourceOnce(page, fragments) {
  await expect.poll(async () => {
    const value = await source(page).inputValue();
    return fragments.map((f) => count(value, f));
  }).toEqual(fragments.map(() => 1));
  const value = await source(page).inputValue();
  for (const marker of ['\\documentclass{article}', '\\begin{document}', '\\end{document}']) expect(count(value, marker)).toBe(1);
  expect(value).not.toMatch(/click me to edit the equation|__PROTECTED_BLOCK_|data-texure-temp-id/);
  return value;
}

const blockedByPage = new WeakMap();
test.use({ viewport: { width: 1920, height: 900 } });
test.beforeEach(async ({ page, context, baseURL }, testInfo) => {
  blockedByPage.set(page, await blockExternalRequests(page, context, baseURL));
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
  const blocked = blockedByPage.get(page) || [];
  const body = Buffer.from(JSON.stringify(blocked, null, 2));
  await testInfo.attach('blocked-requests', { body, contentType: 'application/json' });
  await writeFile(testInfo.outputPath('blocked-requests.json'), body);
  expect(blocked.filter((url) => url !== FONT_CSS)).toEqual([]);
});

test('display equation keeps its caret across every palette group and commits once', async ({ page }, testInfo) => {
  await seed(page, 'Alpha paragraph.\n\n\\[ x + y \\]\n\nOmega paragraph with $q$ end.', 'Omega paragraph');
  await expect(editor(page).locator('.math-block')).toHaveCount(1);

  await editor(page).locator('.math-block').click();
  const field = editor(page).locator('.math-block textarea');
  await expect(field).toBeFocused();
  await expect(field).toHaveValue(' x + y ');
  await expect(ribbonTab(page, 'Equation')).toHaveAttribute('aria-selected', 'true');
  for (let i = 0; i < 5; i += 1) await page.keyboard.press('ArrowLeft');
  expect(await selectionOf(field)).toEqual([2, 2]);

  for (const key of [...groupOrder.slice(1), groupOrder[0], 'greek']) {
    await switchGroup(page, field, key, ' x + y ');
    expect(await selectionOf(field)).toEqual([2, 2]);
  }
  await page.screenshot({ path: testInfo.outputPath('groups-cycled.png'), fullPage: true });

  await symbol(page, '\\alpha').click();
  await expect(field).toHaveValue(' x\\alpha + y ');
  expect(await selectionOf(field)).toEqual([8, 8]);
  await page.keyboard.type('_1');
  await expect(field).toHaveValue(' x\\alpha_1 + y ');

  await switchGroup(page, field, 'structures', ' x\\alpha_1 + y ');
  await page.keyboard.type('k');
  await expect(field).toHaveValue(' x\\alpha_1k + y ');
  await symbol(page, 'Fraction').click();
  await expect(field).toHaveValue(' x\\alpha_1k\\frac{}{} + y ');
  await page.keyboard.type('p');
  await page.keyboard.press('ArrowRight');
  await page.keyboard.press('ArrowRight');
  await page.keyboard.type('r');
  const latex = ' x\\alpha_1k\\frac{p}{r} + y ';
  await expect(field).toHaveValue(latex);
  await expect(editor(page).locator('.math-block')).toHaveCount(1);
  await page.screenshot({ path: testInfo.outputPath('before-commit.png'), fullPage: true });

  await page.keyboard.press('Enter');
  await expectCommitted(page, '.math-block', latex);
  await expect(editor(page).locator('.math-block')).toHaveCount(1);
  await expect(editor(page).locator('.math-inline')).toHaveCount(1);
  const committed = await expectSourceOnce(page, [`\\[\n${latex}\n\\]`, 'Alpha paragraph.', 'Omega paragraph with $q$ end.']);
  expect(count(committed, '\\[')).toBe(1);

  await rebuildVisual(page);
  await expect(editor(page).locator('.math-block')).toHaveCount(1);
  await expect(editor(page).locator('.math-block .katex')).toBeVisible();
  await editor(page).locator('.math-block').click();
  await expect(field).toHaveValue(new RegExp(`^\\s*${latex.trim().replace(/[\\{}^$.*+?()|[\]]/g, '\\$&')}\\s*$`));
  await editor(page).getByText('Alpha paragraph.', { exact: true }).click();
  await expect(ribbonTab(page, 'Equation')).toHaveCount(0);
  await expect(field).toHaveCount(0);
  await expect.poll(() => source(page).inputValue()).toBe(committed);
});

test('inline palette insertion replaces a selection that survives group changes and commits via confirm', async ({ page }) => {
  await seed(page, 'Lead text $a+b+c$ trail text.\n\nSecond paragraph stays.', 'Second paragraph stays.');
  await editor(page).locator('.math-inline').click();
  const field = editor(page).locator('.math-inline input');
  await expect(field).toBeFocused();
  await expect(field).toHaveValue('a+b+c');

  await page.keyboard.press('ArrowLeft');
  await page.keyboard.press('ArrowLeft');
  await page.keyboard.press('Shift+ArrowLeft');
  expect(await selectionOf(field)).toEqual([2, 3]);

  await switchGroup(page, field, 'multidim', 'a+b+c');
  expect(await selectionOf(field)).toEqual([2, 3]);
  await switchGroup(page, field, 'structures', 'a+b+c');
  expect(await selectionOf(field)).toEqual([2, 3]);

  await symbol(page, 'Fraction').click();
  await expect(field).toHaveValue('a+\\frac{}{}+c');
  expect(await selectionOf(field)).toEqual([8, 8]);
  await page.keyboard.type('1');
  await expect(field).toHaveValue('a+\\frac{1}{}+c');

  await switchGroup(page, field, 'operators', 'a+\\frac{1}{}+c');
  for (let i = 0; i < 5; i += 1) await page.keyboard.press('ArrowRight');
  expect(await selectionOf(field)).toEqual([14, 14]);
  await page.keyboard.press('Shift+ArrowLeft');
  await page.keyboard.press('Shift+ArrowLeft');
  expect(await selectionOf(field)).toEqual([12, 14]);
  await symbol(page, '\\times').click();
  await expect(field).toHaveValue(/^a\+\\frac\{1\}\{\}\\times ?$/);
  await page.keyboard.type('d');
  const latex = 'a+\\frac{1}{}\\times d';
  await expect(field).toHaveValue(latex);

  await editor(page).locator('.math-inline button[title="Confirm equation"]').click();
  await expectCommitted(page, '.math-inline', latex);
  await expect(editor(page).locator('.math-inline')).toHaveCount(1);
  const committed = await expectSourceOnce(page, [`Lead text $${latex}$ trail text.`, 'Second paragraph stays.']);

  await rebuildVisual(page);
  await expect(editor(page).locator('.math-inline')).toHaveCount(1);
  await editor(page).locator('.math-inline').click();
  await expect(field).toHaveValue(latex);
  await page.keyboard.press('Enter');
  await expect(ribbonTab(page, 'Equation')).toHaveCount(0);
  await expect.poll(() => source(page).inputValue()).toBe(committed);
});

test('new display equation from Insert accepts typing after group changes and every commit closes the Equation tab', async ({ page }, testInfo) => {
  await seed(page, 'First line here $m$ ok.\n\nLast line here.', 'Last line here.');
  await caretAfter(page, 'Last line here.');
  await ribbonTab(page, 'Insert').click();
  await page.getByRole('tabpanel', { name: 'Insert' }).getByRole('button', { name: /^Display Equation/ }).click();

  const field = editor(page).locator('.math-block textarea');
  await expect(field).toBeFocused();
  await expect(field).toHaveValue('');
  await expect(ribbonTab(page, 'Equation')).toHaveAttribute('aria-selected', 'true');

  await page.keyboard.type('z');
  await switchGroup(page, field, 'relations', 'z');
  await symbol(page, '=').click();
  await expect(field).toHaveValue('z=');
  await switchGroup(page, field, 'arrows', 'z=');
  await page.keyboard.type('w');
  await symbol(page, '\\rightarrow').click();
  await page.keyboard.type('0');
  const latex = 'z=w\\rightarrow0';
  await expect(field).toHaveValue(latex);
  await page.screenshot({ path: testInfo.outputPath('before-commit.png'), fullPage: true });

  await editor(page).getByText('Last line here.', { exact: true }).click();
  await expectCommitted(page, '.math-block', latex);
  await expect(editor(page).locator('.math-block')).toHaveCount(1);
  await expectSourceOnce(page, [`\\[\n${latex}\n\\]`, 'First line here $m$ ok.', 'Last line here.']);

  await editor(page).locator('.math-inline').click();
  const inline = editor(page).locator('.math-inline input');
  await expect(inline).toHaveValue('m');
  await switchGroup(page, inline, 'greek', 'm');
  await page.keyboard.press('ArrowLeft');
  expect(await selectionOf(inline)).toEqual([0, 0]);
  await symbol(page, '\\pi').click();
  await expect(inline).toHaveValue('\\pi m');
  await page.keyboard.press('Enter');
  await expectCommitted(page, '.math-inline', '\\pi m');
  const committed = await expectSourceOnce(page, [`\\[\n${latex}\n\\]`, 'First line here $\\pi m$ ok.', 'Last line here.']);

  await rebuildVisual(page);
  await expect(editor(page).locator('.math-block')).toHaveCount(1);
  await expect(editor(page).locator('.math-inline')).toHaveCount(1);
  await expect(ribbonTab(page, 'Equation')).toHaveCount(0);
  await expect.poll(() => source(page).inputValue()).toBe(committed);
});

test('palette command inserted directly before existing letters stays a separate valid token', async ({ page }, testInfo) => {
  await seed(page, 'Token check $m$ here.\n\nAfter paragraph.', 'After paragraph.');
  await editor(page).locator('.math-inline').click();
  const field = editor(page).locator('.math-inline input');
  await expect(field).toHaveValue('m');
  await page.keyboard.press('ArrowLeft');
  expect(await selectionOf(field)).toEqual([0, 0]);
  await switchGroup(page, field, 'greek', 'm');
  await symbol(page, '\\pi').click();
  const latex = '\\pi m';
  await expect(field).toHaveValue(latex);
  const [caret] = await selectionOf(field);
  expect(latex.slice(0, caret).trimEnd()).toBe('\\pi');
  expect(latex.slice(caret).trimStart()).toBe('m');

  await page.keyboard.press('Enter');
  await expectCommitted(page, '.math-inline', latex);
  await expect(editor(page).locator('.math-inline .katex-html')).toHaveText(/^πm$/);
  await page.screenshot({ path: testInfo.outputPath('committed.png'), fullPage: true });
  await expectSourceOnce(page, [`Token check $${latex}$ here.`, 'After paragraph.']);
});

test('palette insertion is one undoable step that keeps surrounding text', async ({ page }) => {
  await seed(page, 'Undo check $m$ here.\n\nAfter paragraph.', 'After paragraph.');
  await editor(page).locator('.math-inline').click();
  const field = editor(page).locator('.math-inline input');
  await expect(field).toHaveValue('m');
  await page.keyboard.press('ArrowLeft');
  await switchGroup(page, field, 'greek', 'm');
  await symbol(page, '\\pi').click();
  await expect(field).toHaveValue('\\pi m');

  await page.keyboard.press('ControlOrMeta+z');
  await expect(field).toHaveValue('m');
  await page.keyboard.press('ControlOrMeta+Shift+z');
  await expect(field).toHaveValue('\\pi m');

  await page.keyboard.press('Enter');
  await expectCommitted(page, '.math-inline', '\\pi m');
  await expectSourceOnce(page, ['Undo check $\\pi m$ here.', 'After paragraph.']);
});
