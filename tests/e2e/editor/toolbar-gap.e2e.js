import { test, expect } from '@playwright/test';
import { readFile, writeFile } from 'node:fs/promises';
import { blockExternalRequests } from '../../support/documentJourney.js';
import { inspectPdf } from '../../support/pdf.js';

const doc = (body) => `\\documentclass{article}\n\\begin{document}\n${body}\n\\end{document}`;
const editor = (page) => page.locator('.latex-render-visual-editor');
const source = (page) => page.getByRole('textbox', { name: 'LaTeX source' });
const button = (page, name) => page.getByRole('button', { name, exact: true });
const inSource = (text) => new RegExp(text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'));
const visible = (page, text) => editor(page).getByText(text, { exact: true });

const TAIL = 'Leave this alone.\n\nKeep $a+b$ intact.';
const BODY = `Format sample\n\n${TAIL}`;

async function seed(page, body = BODY) {
  await source(page).fill(doc(body));
  await expect(editor(page)).toContainText('Format sample');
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
    throw new Error(`Could not place caret after ${value}`);
  }, text);
  await editor(page).dispatchEvent('mouseup');
}

async function rebuildVisual(page) {
  await button(page, 'Source').click();
  await expect(editor(page)).toHaveCount(0);
  await button(page, 'Split').click();
  await expect(editor(page)).toBeVisible();
}

// The untouched paragraphs, the inline math and the document wrapper must survive every edit exactly once.
async function expectDocumentPreserved(page) {
  const value = await source(page).inputValue();
  expect(value).toMatch(/^\\documentclass\{article\}\n(?:\\usepackage(?:\[[^\]]*\])?\{[^}]+\}\n)*\\begin\{document\}\n/);
  for (const marker of [/\\documentclass\{/g, /\\begin\{document\}/g, /\\end\{document\}/g]) {
    expect(value.match(marker)).toHaveLength(1);
  }
  expect(value).toMatch(/\\end\{document\}\s*$/);
  expect(value.match(/Leave this alone\./g)).toHaveLength(1);
  expect(value.match(/Keep \$a\+b\$ intact\./g)).toHaveLength(1);
  expect(value).toMatch(/Leave this alone\.\n\nKeep \$a\+b\$ intact\.\n+\\end\{document\}/);
  expect(value).not.toMatch(/__PROTECTED_BLOCK_|\\textbf\{\s*\}|\\textit\{\s*\}|\\underline\{\s*\}/);
  await expect(visible(page, 'Leave this alone.')).toBeVisible();
  await expect(editor(page).locator('.math-inline')).toHaveCount(1);
}

const normalized = (value) => value.replace(/\\begin\{document\}\n+/, '\\begin{document}\n').replace(/\n+\\end\{document\}/, '\n\\end{document}');
const expectSourceEquivalent = async (page, expected) => {
  await expect.poll(async () => normalized(await source(page).inputValue())).toBe(normalized(expected));
};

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

const redoCases = [
  {
    name: 'Heading 2',
    apply: async (page) => {
      await button(page, 'Heading Styles').click();
      await page.getByRole('menuitem', { name: /^Heading 2 / }).click();
    },
    visual: (page) => expect(editor(page).locator('h2')).toHaveText('Format sample'),
    cleared: (page) => expect(editor(page).locator('h2')).toHaveCount(0),
    latex: String.raw`\subsection{Format sample}`,
  },
  {
    name: 'Bullet List',
    apply: (page) => button(page, 'Bullet List').click(),
    visual: (page) => expect(editor(page).locator('ul > li')).toHaveText('Format sample'),
    cleared: (page) => expect(editor(page).locator('ul')).toHaveCount(0),
    latex: '\\begin{itemize}\n  \\item Format sample',
  },
  {
    name: 'Numbered List',
    apply: (page) => button(page, 'Numbered List').click(),
    visual: (page) => expect(editor(page).locator('ol > li')).toHaveText('Format sample'),
    cleared: (page) => expect(editor(page).locator('ol')).toHaveCount(0),
    latex: '\\begin{enumerate}\n  \\item Format sample',
  },
  {
    name: 'Align Center',
    apply: (page) => button(page, 'Align Center').click(),
    visual: (page) => expect(visible(page, 'Format sample')).toHaveCSS('text-align', 'center'),
    cleared: (page) => expect(visible(page, 'Format sample')).not.toHaveCSS('text-align', 'center'),
    latex: '\\begin{center}\nFormat sample\n\\end{center}',
  },
];

for (const c of redoCases) {
  test(`Redo after Undo reapplies ${c.name} in the editor and LaTeX`, async ({ page }) => {
    await seed(page);
    const original = await source(page).inputValue();
    await selectText(page, 'Format sample');
    await c.apply(page);
    await c.visual(page);
    await expect(source(page)).toHaveValue(inSource(c.latex));
    await button(page, 'Undo').click();
    await c.cleared(page);
    await expectSourceEquivalent(page, original);
    await button(page, 'Redo').click();
    await c.visual(page);
    await expect(source(page)).toHaveValue(inSource(c.latex));
    await expectDocumentPreserved(page);
    await rebuildVisual(page);
    await c.visual(page);
    await expectDocumentPreserved(page);
  });
}

for (const [name, tag, command] of [
  ['Bold', 'b,strong', 'textbf'],
  ['Italic', 'i,em', 'textit'],
  ['Underline', 'u', 'underline'],
]) {
  test(`${name} on a partial-word selection formats only the selected letters`, async ({ page }) => {
    await seed(page);
    await selectText(page, 'mat');
    await button(page, name).click();
    await expect(editor(page).locator(tag)).toHaveText('mat');
    await expect(source(page)).toHaveValue(inSource(`For\\${command}{mat} sample\n\nLeave this alone.`));
    await rebuildVisual(page);
    await expect(editor(page).locator(tag)).toHaveText('mat');
    await expect(editor(page).locator('p').first()).toHaveText('Format sample');
    await expectDocumentPreserved(page);
  });
}

test('Bold at a collapsed caret formats text typed next and leaves the word intact', async ({ page }) => {
  await seed(page);
  await caretAfter(page, 'For');
  await button(page, 'Bold').click();
  await page.keyboard.type('XY');
  await expect(editor(page).locator('b,strong')).toHaveText('XY');
  await expect(source(page)).toHaveValue(inSource('For\\textbf{XY}mat sample\n\nLeave this alone.'));
  await rebuildVisual(page);
  await expect(editor(page).locator('b,strong')).toHaveText('XY');
  await expect(editor(page).locator('p').first()).toHaveText('ForXYmat sample');
  await expectDocumentPreserved(page);
});

test('formatting toggles at a collapsed caret without typing leave the document unchanged', async ({ page }) => {
  await seed(page);
  const original = await source(page).inputValue();
  await caretAfter(page, 'Format');
  for (const name of ['Bold', 'Italic', 'Underline']) await button(page, name).click();
  await expectSourceEquivalent(page, original);
  await rebuildVisual(page);
  await expectSourceEquivalent(page, original);
  await expect(editor(page).locator('b,strong,i,em,u')).toHaveCount(0);
  await expectDocumentPreserved(page);
});

test('a document formatted with several ribbon controls exports a real PDF with the bundled engine', async ({ page, context }, testInfo) => {
  test.setTimeout(5 * 60 * 1000);
  await seed(page, 'Format sample\n\nJustified gamma paragraph.\n\nIndented delta paragraph.\n\nListed epsilon item\n\nLeave this alone.\n\nKeep $a+b$ intact.');
  await selectText(page, 'Format sample');
  await button(page, 'Heading Styles').click();
  await page.getByRole('menuitem', { name: /^Heading 1 / }).click();
  await expect(editor(page).locator('h1')).toHaveText('Format sample');
  await selectText(page, 'Justified gamma paragraph.');
  await button(page, 'Align Center').click();
  await selectText(page, 'Justified gamma paragraph.');
  await button(page, 'Justify').click();
  await selectText(page, 'Indented delta paragraph.');
  await page.keyboard.press('Tab');
  await selectText(page, 'Listed epsilon item');
  await button(page, 'Bullet List').click();
  await selectText(page, 'gamma');
  await button(page, 'Bold').click();
  await page.screenshot({ path: testInfo.outputPath('formatted-action.png'), fullPage: true });

  const latex = await source(page).inputValue();
  await writeFile(testInfo.outputPath('formatted.tex'), latex);
  for (const marker of [
    String.raw`\section{Format sample}`,
    String.raw`\begin{justify}`,
    String.raw`\textbf{gamma}`,
    String.raw`\leftskip=18pt`,
    '\\begin{itemize}\n  \\item Listed epsilon item',
  ]) expect(latex).toContain(marker);
  await expectDocumentPreserved(page);

  const blocked = blockedRequests.get(page);
  const assets = [];
  context.on('response', (response) => {
    const { pathname } = new URL(response.url());
    if (pathname.startsWith('/browser-compiler/')) assets.push({ path: pathname, status: response.status() });
  });
  page.on('dialog', (dialog) => dialog.dismiss());
  const downloadEvent = page.waitForEvent('download');
  const alertEvent = page.waitForEvent('dialog');
  downloadEvent.catch(() => {});
  alertEvent.catch(() => {});
  await button(page, 'File menu').click();
  await page.getByRole('menuitem', { name: /^Export PDF/ }).click();
  const outcome = await Promise.race([
    downloadEvent.then((download) => ({ download })),
    alertEvent.then((dialog) => ({ alert: dialog.message() })),
  ]);
  if (outcome.alert) {
    const dialog = page.locator('div.fixed').filter({ has: page.getByText('LaTeX Compiler Log', { exact: true }) });
    const log = await dialog.locator('pre').innerText().catch(() => '');
    await writeFile(testInfo.outputPath('compiler-log.txt'), log);
    throw new Error(`${outcome.alert}\n${log}`);
  }
  expect(outcome.download.suggestedFilename()).toBe('Untitled.pdf');
  const exportedPath = testInfo.outputPath('formatted-export.pdf');
  await outcome.download.saveAs(exportedPath);
  const pdf = inspectPdf(await readFile(exportedPath));
  expect(pdf.header).toBe('%PDF-');
  expect(pdf.size).toBeGreaterThan(2000);
  expect(pdf.hasEof).toBe(true);
  expect(pdf.hasPage).toBe(true);
  // Body text is not asserted: TeX splits words into kerned TJ fragments in Computer Modern encoding, which
  // support/pdf.js does not decode. The serialized source above, the compiled bold fonts and the page structure
  // are the portable checks; body words were confirmed separately with macOS PDFKit as local evidence only.
  expect(pdf.text).toMatch(/\/BaseFont\s*\/[A-Z]{6}\+CMBX12/);
  expect(pdf.text).toMatch(/\/BaseFont\s*\/[A-Z]{6}\+CMBX10/);
  expect(assets).toContainEqual({ path: '/browser-compiler/busytex/texlive-recommended.data', status: 200 });
  expect(blocked.filter((url) => /\/api\/|localhost:5001|latexonline\.cc|rtex\.probably\.rocks/i.test(url))).toEqual([]);
  await expect(source(page)).toHaveValue(latex);
  await page.screenshot({ path: testInfo.outputPath('formatted-result.png'), fullPage: true });
});
