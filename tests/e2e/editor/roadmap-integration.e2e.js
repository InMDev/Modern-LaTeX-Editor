import { test, expect } from '@playwright/test';
import { readFile } from 'node:fs/promises';
import { pathToFileURL } from 'node:url';
import { blockExternalRequests } from '../../support/documentJourney.js';
import { pdfLines } from '../../support/pdf.js';
import { customMargins, openLayout } from '../../support/layoutTab';

test('a two-column scientific article retains its section links and units after a margin edit', async ({ page, context, baseURL, browser }, info) => {
  test.setTimeout(120000);
  await blockExternalRequests(page, context, baseURL);
  await page.goto(new URL('?mode=document', baseURL).href);
  const source = page.getByRole('textbox', { name: 'LaTeX source', exact: true });
  const article = String.raw`\documentclass{article}
\usepackage[margin=1in]{geometry}
\usepackage{siunitx,multicol}
\begin{document}
Control paragraph.
\begin{multicols}{2}
\section{Measurements}\label{sec:result}
Distance \qty{5}{\metre}. Time $t=\qty{2}{\second}$.
\columnbreak
\section{Review}
See \ref{sec:result}.
\end{multicols}
\end{document}`;
  await source.fill(article);
  const editor = page.getByRole('textbox', { name: 'Visual editor' });
  await expect(editor.locator('.texure-columns')).toHaveCSS('column-count', '2');
  await expect(editor.locator('.texure-columns .katex')).toHaveCount(2);
  await openLayout(page);
  await customMargins(page, { Left: '1.3' });
  await expect(source).toHaveValue(/left=1\.3in/);
  await expect(editor.locator(':scope > p').first()).toHaveText('Control paragraph.');
  await source.press('ControlOrMeta+f');
  const query = page.getByRole('textbox', { name: 'Find', exact: true });
  await query.fill('Measurements');
  await expect(page.locator('.source-editor__highlight mark')).toHaveText('Measurements');
  await expect(source).toHaveValue(/\\qty\{5\}\{\\metre\}/);
  await expect(editor.locator('.texure-columns')).toHaveCSS('column-count', '2');
  async function download(item, filename) {
    await page.getByRole('button', { name: 'File menu' }).click();
    const waiting = page.waitForEvent('download');
    await page.getByRole('menuitem', { name: item }).click();
    const path = info.outputPath(filename);
    await (await waiting).saveAs(path);
    return path;
  }
  const pdf = await download(/^Export PDF/, 'article.pdf');
  const lines = pdfLines(await readFile(pdf));
  const left = lines.find(line => /Measurements/.test(line.text));
  const right = lines.find(line => /Review/.test(line.text));
  expect(left).toBeDefined();
  expect(right.x - left.x).toBeGreaterThan(100);
  expect(Math.abs(left.y - right.y)).toBeLessThan(5);
  expect(lines.map(l => l.text).join('').replaceAll(' ', '')).toContain('Distance5m');
  const html = await download('Export accessible HTML', 'article.html');
  const offline = await browser.newContext({ offline: true, viewport: { width: 1000, height: 800 } });
  try {
    const reader = await offline.newPage();
    await reader.goto(pathToFileURL(html).href);
    await expect(reader.getByRole('navigation', { name: 'Contents' }).getByRole('link', { name: 'Measurements' })).toBeVisible();
    await expect(reader.locator('main .texure-columns')).toHaveCSS('column-count', '2');
    await expect(reader.locator('main .texure-columns math')).toHaveCount(2);
  } finally {
    await offline.close();
  }
});

test('a compiler error inside multicols jumps to the authored line after package inference', async ({ page, context, baseURL }) => {
  test.setTimeout(180000);
  await blockExternalRequests(page, context, baseURL);
  await page.goto(new URL('?mode=document', baseURL).href);
  const source = page.getByRole('textbox', { name: 'LaTeX source', exact: true });
  const article = String.raw`\documentclass{article}
\begin{document}
\begin{multicols}{2}
Before.
\MissingColumnMacro
After.
\end{multicols}
\end{document}`;
  await source.fill(article);
  await page.getByRole('button', { name: 'File menu' }).click();
  await page.getByRole('menuitem', { name: /^Settings/ }).click();
  await page.getByRole('button', { name: 'Show logs' }).click();

  const dialog = page.getByRole('dialog', { name: 'LaTeX Compiler Log' });
  await expect(dialog.locator('pre')).toContainText(/l\.6\s+\\MissingColumnMacro/, { timeout: 120000 });
  const error = dialog.getByRole('list', { name: 'Compiler diagnostics' })
    .getByRole('listitem').filter({ hasText: 'Undefined control sequence' });
  await error.getByRole('button', { name: 'Go to line 5', exact: true }).click();
  await expect(source).toBeFocused();
  await expect(source).toHaveValue(article);
  expect(await source.evaluate(el => el.value.slice(el.selectionStart, el.selectionEnd))).toBe('\\MissingColumnMacro');
});
