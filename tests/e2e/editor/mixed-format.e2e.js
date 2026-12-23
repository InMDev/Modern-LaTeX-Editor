import { test, expect } from '@playwright/test';
import { readFile, writeFile } from 'node:fs/promises';
import { blockExternalRequests } from '../../support/documentJourney.js';
import { inspectPdf } from '../../support/pdf.js';

const doc = (body) => `\\documentclass{article}\n\\begin{document}\n${body}\n\\end{document}`;
const editor = (page) => page.locator('.latex-render-visual-editor');
const source = (page) => page.getByRole('textbox', { name: 'LaTeX source' });
const button = (page, name) => page.getByRole('button', { name, exact: true });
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

const blockedRequests = new WeakMap();
test.use({ viewport: { width: 1920, height: 900 } });
test.beforeEach(async ({ page, context, baseURL }) => {
  blockedRequests.set(page, await blockExternalRequests(page, context, baseURL));
  await page.goto(new URL('?mode=document', baseURL).href);
  await expect(page).toHaveTitle('Modern LaTex');
  await expect(button(page, 'File menu')).toBeVisible();
  await expect(button(page, 'Split')).toBeVisible();
  await expect(source(page)).toHaveValue(/Rich Text and Math Demo/);
  await expect(editor(page)).toBeVisible();
});
test.afterEach(async ({ page }, testInfo) => {
  const body = Buffer.from(JSON.stringify(blockedRequests.get(page) || [], null, 2));
  await testInfo.attach('blocked-requests', { body, contentType: 'application/json' });
  await writeFile(testInfo.outputPath('blocked-requests.json'), body);
});

const seed = async (page, body, text = 'Format sample') => {
  await source(page).fill(doc(body));
  await expect(editor(page)).toContainText(text);
};
const word = (page, text) => editor(page).getByText(text, { exact: true });
const textStyle = (page, text, prop) => editor(page).evaluate((root, [value, name]) => {
  const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
  while (walker.nextNode()) {
    if (walker.currentNode.data.trim() === value) return getComputedStyle(walker.currentNode.parentElement)[name];
  }
  return null;
}, [text, prop]);
const left = (locator) => locator.evaluate((el) => el.getBoundingClientRect().left);
const expectIndented = async (page, text) => {
  const base = await left(word(page, 'Leave this alone.'));
  await expect.poll(async () => (await left(editor(page).getByText(text).first())) - base).toBeCloseTo(24);
};

test('Justify after Tab keeps the indented paragraph justified after a rebuild', async ({ page }) => {
  await seed(page, 'Format sample\n\nLeave this alone.');
  await selectText(page, 'Format sample');
  await page.keyboard.press('Tab');
  await selectText(page, 'Format sample');
  await button(page, 'Justify').click();
  await expect(word(page, 'Format sample')).toHaveCSS('text-align', 'justify');
  await expect(source(page)).toHaveValue(/\\begin\{justify\}\s+\{\\advance\\leftskip by 18pt\\relax\s+Format sample\s+\\par\}\s+\\end\{justify\}/);
  await rebuildVisual(page);
  const block = word(page, 'Format sample');
  await expect(block).toHaveCSS('margin-left', '24px');
  await expect(block).toHaveCSS('text-align', 'justify');
  await expect(block).toHaveJSProperty('tagName', 'P');
});

test('Justify after Tab on a centered paragraph keeps justify and indent after a rebuild', async ({ page }) => {
  await seed(page, '\\begin{center}\nFormat sample\n\\end{center}\n\nLeave this alone.');
  await selectText(page, 'Format sample');
  await page.keyboard.press('Tab');
  await selectText(page, 'Format sample');
  await button(page, 'Justify').click();
  // The indent sits inside the environment: \justifying resets \leftskip, which would drop an outer indent in the PDF.
  await expect(source(page)).toHaveValue(/\\begin\{justify\}\s+\{\\advance\\leftskip by 18pt\\relax\s+Format sample\s+\\par\}\s+\\end\{justify\}/);
  await expect(source(page)).not.toHaveValue(/\{\\leftskip=18pt\\relax\s+\\begin\{justify\}/);
  await rebuildVisual(page);
  await expect(word(page, 'Format sample')).toHaveCSS('margin-left', '24px');
  await expect(word(page, 'Format sample')).toHaveCSS('text-align', 'justify');
});

// An absolute \leftskip replaces center's stretchable glue, so TeX sets this flush left; the group stays exact source.
test('a handwritten absolute indent group inside center is kept as raw source', async ({ page }) => {
  const group = '{\\leftskip=18pt\\relax\nFormat sample\n\\par}';
  await seed(page, `\\begin{center}\n${group}\n\\end{center}\n\nLeave this alone.`);
  const raw = editor(page).locator('[data-texure-latex]');
  await expect(raw).toHaveCount(1);
  await expect(raw).toHaveAttribute('data-texure-latex', group);
  await expect(raw).toHaveAttribute('contenteditable', 'false');
  await expect(word(page, 'Leave this alone.')).toHaveCSS('text-align', 'justify');
  await expect(source(page)).toHaveValue(new RegExp(group.replace(/[\\^$.*+?()[\]{}|]/g, '\\$&')));
});

test('Bold off a nested italic substring keeps bold on the following underline sibling', async ({ page }) => {
  await seed(page, '\\textbf{Format \\textit{nested sample} tail \\underline{under}} after', 'nested sample');
  await selectText(page, 'sample');
  await button(page, 'Bold').click();
  const tex = () => source(page).inputValue();
  await expect(source(page)).toHaveValue(/\\textbf\{\\underline\{under\}\}|\\underline\{\\textbf\{under\}\}/);
  expect(await tex()).not.toMatch(/\\textbf\{[^{}]*sample/);
  await rebuildVisual(page);
  await expect(editor(page).locator('u')).toHaveText('under');
  expect(await textStyle(page, 'under', 'fontWeight')).toBe('700');
  expect(await textStyle(page, 'sample', 'fontWeight')).toBe('400');
  expect(await textStyle(page, 'sample', 'fontStyle')).toBe('italic');
  expect(await textStyle(page, 'nested', 'fontWeight')).toBe('700');
  expect(await textStyle(page, 'after', 'fontWeight')).toBe('400');
});

test('Bold on plain words beside a bold italic word adds exactly one textbf', async ({ page }) => {
  await seed(page, 'Format \\textbf{\\textit{sample}} words');
  await selectText(page, 'words');
  await button(page, 'Bold').click();
  await expect(source(page)).toHaveValue(/\\textbf\{\s*words\s*\}/);
  const tex = await source(page).inputValue();
  expect(tex.match(/\\textbf/g)).toHaveLength(2);
  expect(tex.match(/\\textit/g)).toHaveLength(1);
});

const literalIndent = '{\\leftskip=18pt\\relax\nnot an indent\n\\par}';
for (const env of ['lstlisting', 'verbatim']) {
  test(`literal leftskip text inside a top-level ${env} stays code across an edit and rebuild`, async ({ page }) => {
    const code = literalIndent;
    await seed(page, `Format sample\n\n\\begin{${env}}\n${code}\n\\end{${env}}`);
    const input = editor(page).locator('.texure-codeblock textarea');
    await expect(input).toHaveValue(code);
    await expect(editor(page)).not.toContainText('__PROTECTED_BLOCK_');
    await selectText(page, 'Format sample');
    await button(page, 'Bold').click();
    await expect(source(page)).toHaveValue(inSource(`\\begin{lstlisting}\n${code}\n\\end{lstlisting}`));
    await rebuildVisual(page);
    await expect(input).toHaveValue(code);
  });
}

test('code with unbalanced braces inside an indent group stays indented and literal', async ({ page }) => {
  const code = '} {{ }';
  await seed(page, `{\\leftskip=18pt\\relax\nFormat sample\n\\begin{verbatim}\n${code}\n\\end{verbatim}\n\\par}\n\nLeave this alone.`);
  await expect(editor(page).locator('.texure-codeblock textarea')).toHaveValue(code);
  await expectIndented(page, 'Format sample');
  await expect(editor(page)).not.toContainText('\\leftskip');
});

for (const [name, snippet, visible] of [
  ['verb', '\\verb|}|', null],
  ['verb with an opening brace', '\\verb+{+', null],
  ['a comment after an escaped backslash', '\\\\% a stray } here', null],
  ['comment', '% a stray } here', null],
  ['inline math', '$a}$', null],
  ['display math', '\\[ a } \\]', null],
  ['escaped dollar and percent', '\\$5 \\% kept', '$5 % kept'],
]) {
  test(`an indent group containing ${name} with a literal brace keeps its indentation`, async ({ page }) => {
    await seed(page, `{\\leftskip=18pt\\relax\nFormat sample ${snippet}\n\\par}\n\nLeave this alone.`);
    const block = editor(page).locator('p, div').filter({ hasText: 'Format sample' }).last();
    await expectIndented(page, 'Format sample');
    await expect(editor(page)).not.toContainText('\\leftskip');
    await expect(editor(page)).not.toContainText('\\par}');
    await expect(word(page, 'Leave this alone.')).toHaveCSS('margin-left', '0px');
    if (visible) await expect(block).toContainText(visible);
  });
}

test('Tab on a paragraph with a percent-encoded link keeps the indent and the URL across a rebuild', async ({ page }) => {
  const url = 'http://a.com/x%20y?q=1';
  await seed(page, 'Format sample \\href{http://a.com/x\\%20y?q=1}{link} tail\n\nLeave this alone.');
  await expect(editor(page).locator('a')).toHaveAttribute('href', url);
  await selectText(page, 'Format sample');
  await page.keyboard.press('Tab');
  await expect(source(page)).toHaveValue(inSource('{\\leftskip=18pt\\relax\nFormat sample \\href{http://a.com/x\\%20y?q=1}{link} tail\n\\par}'));
  await rebuildVisual(page);
  await expectIndented(page, 'Format sample');
  await expect(editor(page).locator('a')).toHaveAttribute('href', url);
  await expect(editor(page)).not.toContainText('\\leftskip');
});

test('a handwritten indent group with a raw percent in a link URL keeps its indentation', async ({ page }) => {
  await seed(page, '{\\leftskip=18pt\\relax\nFormat sample \\href{http://a.com/x%20y}{link}\n\\par}\n\nLeave this alone.');
  await expectIndented(page, 'Format sample');
  await expect(editor(page).locator('a')).toHaveAttribute('href', 'http://a.com/x%20y');
  await expect(editor(page)).not.toContainText('\\leftskip');
});

test('braced mintinline inside an indent group keeps the indent and following text', async ({ page }) => {
  await seed(page, '{\\leftskip=18pt\\relax\nFormat sample \\mintinline{c}{x}\n\\par} {after}\n\nLeave this alone.');
  await expectIndented(page, 'Format sample');
  await expect(editor(page).locator('.texure-inline-code')).toHaveText('x');
  await expect(editor(page)).toContainText('after');
  await expect(editor(page)).not.toContainText('\\leftskip');
  await expect(editor(page)).not.toContainText('mintinline');
});

test('plain and bold-nested links with percent and anchors survive a visual edit, a rebuild and a real PDF export', async ({ page, context }, testInfo) => {
  test.setTimeout(5 * 60 * 1000);
  const plain = 'http://a.com/x%20y#top';
  const nested = 'http://a.com/b%2Fc?q=1#sec';
  await seed(page, 'Format sample \\href{http://a.com/x\\%20y\\#top}{plain}\n\n\\textbf{bold \\href{http://a.com/b\\%2Fc?q=1\\#sec}{nested}}\n\nLeave this alone.');
  const hrefs = () => editor(page).locator('a').evaluateAll((links) => links.map((a) => a.getAttribute('href')));
  await expect.poll(hrefs).toEqual([plain, nested]);
  await selectText(page, 'Format sample');
  await page.keyboard.press('Tab');
  const latex = await source(page).inputValue();
  await writeFile(testInfo.outputPath('links.tex'), latex);
  expect(latex).toContain('\\href{http://a.com/x\\%20y\\#top}{plain}');
  expect(latex).toContain('\\textbf{bold \\href{http://a.com/b\\%2Fc?q=1\\#sec}{nested}}');
  await rebuildVisual(page);
  await expect.poll(hrefs).toEqual([plain, nested]);
  await expectIndented(page, 'Format sample');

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
  const exportedPath = testInfo.outputPath('links.pdf');
  await outcome.download.saveAs(exportedPath);
  const pdf = inspectPdf(await readFile(exportedPath));
  expect(pdf.header).toBe('%PDF-');
  expect(pdf.hasPage).toBe(true);
  const uris = [...pdf.text.matchAll(/\/URI\s*\(((?:\\.|[^\\)])*)\)/g)].map((m) => m[1]);
  expect(uris).toEqual(expect.arrayContaining([plain, nested]));
  expect(uris.some((u) => u.includes('\\'))).toBe(false);
  expect(blockedRequests.get(page).filter((url) => /\/api\/|localhost:5001|latexonline\.cc|rtex\.probably\.rocks/i.test(url))).toEqual([]);
});

test('a link URL with a backslash is percent-encoded so the link survives a rebuild', async ({ page }) => {
  await seed(page, 'Format sample \\href{http://a.com/\\x}{bs}\n\nLeave this alone.');
  await expect(editor(page).locator('a')).toHaveAttribute('href', 'http://a.com/\\x');
  await selectText(page, 'Format sample');
  await page.keyboard.press('Tab');
  await expect(source(page)).toHaveValue(inSource('\\href{http://a.com/\\%5Cx}{bs}'));
  await rebuildVisual(page);
  await expect(editor(page).locator('a')).toHaveAttribute('href', 'http://a.com/%5Cx');
  await expect(editor(page).locator('a')).toHaveText('bs');
});

for (const [body, plain] of [
  ['\\section{Head \\textmd{Bold} word}', 'Bold'],
  ['\\subsection{Head \\textmd{Bold} word}', 'Bold'],
  ['\\textbf{Head \\textmd{Bold} word}', 'Bold'],
]) {
  test(`textmd reset in ${body.slice(1, body.indexOf('{'))} renders normal weight and survives an edit and a rebuild`, async ({ page }) => {
    await seed(page, `${body}\n\nFormat sample`);
    expect(await textStyle(page, plain, 'fontWeight')).toBe('400');
    expect(await textStyle(page, 'Head', 'fontWeight')).toBe('700');
    await selectText(page, 'Format sample');
    await button(page, 'Italic').click();
    await expect(source(page)).toHaveValue(inSource(`${body}\n\n\\textit{Format sample}`));
    await rebuildVisual(page);
    expect(await textStyle(page, plain, 'fontWeight')).toBe('400');
    expect(await textStyle(page, 'word', 'fontWeight')).toBe('700');
    await expect(source(page)).toHaveValue(inSource(body));
  });
}

test('mintinline keeps its code text and language in the visual editor; serialization uses texttt (baseline)', async ({ page }) => {
  await seed(page, 'Format sample \\mintinline{python}|x = {1}|');
  const code = editor(page).locator('.texure-inline-code');
  await expect(code).toHaveText('x = {1}');
  await expect(code).toHaveAttribute('data-texure-code-lang', 'python');
  await selectText(page, 'Format sample');
  await button(page, 'Bold').click();
  await expect(source(page)).toHaveValue(inSource('\\texttt{x = \\{1\\}}'));
  await rebuildVisual(page);
  await expect(editor(page).locator('.texure-inline-code')).toHaveText('x = {1}');
});
