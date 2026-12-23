import { test, expect } from '@playwright/test';
import { pathToFileURL } from 'node:url';
import { blockExternalRequests } from '../../support/documentJourney.js';

test('a mixed authoring document downloads as an offline reader with tables, linked notes and literal custom source', async ({ page, context, browser, baseURL }, testInfo) => {
  await blockExternalRequests(page, context, baseURL);
  await page.goto(new URL('?mode=document', baseURL).href);
  const custom = String.raw`\decision{Ship <Thursday> & Friday}`;
  const document = String.raw`\documentclass{article}
\begin{document}
\section{Results}
Value $\frac{1}{2}$\footnote{See \textbf{the \textit{nested} result} and $x^2$.} and one override\footnote[1]{A different note}.

\begin{tabular}{ll}
{Team} & {Percent} \\
{R\&D} & {12\%} \\
\end{tabular}

${custom}

\includegraphics{https://example.org/linked-image.png}
\end{document}`;
  await page.getByRole('textbox', { name: 'LaTeX source' }).fill(document);
  const editor = page.locator('.latex-render-visual-editor');
  await expect(editor.getByRole('button', { name: 'Edit footnote 1' })).toHaveCount(2);
  await editor.getByRole('textbox', { name: 'Row 2, column 2' }).fill('25%');
  await expect(page.getByRole('textbox', { name: 'LaTeX source' })).toHaveValue(/25\\%/);
  await page.getByRole('button', { name: 'File menu' }).click();
  const file = page.waitForEvent('download');
  await page.getByRole('menuitem', { name: 'Export accessible HTML' }).press('Enter');
  const path = testInfo.outputPath('authored-document.html');
  await (await file).saveAs(path);
  const offline = await browser.newContext({ offline: true, viewport: { width: 360, height: 600 } });
  try {
    const reader = await offline.newPage();
    const requests = [];
    reader.on('request', (request) => { if (/^https?:/.test(request.url())) requests.push(request.url()); });
    await reader.goto(pathToFileURL(path).href);
    await expect(reader.getByRole('navigation', { name: 'Contents' }).getByRole('link', { name: 'Results' })).toBeVisible();
    await expect(reader.locator('main > p math mfrac')).toHaveCount(1);
    await expect(reader.getByRole('table').getByRole('cell')).toHaveText(['Team', 'Percent', 'R&D', '25%']);
    await expect(reader.locator('main code')).toHaveText(custom);
    await expect(reader.getByRole('link', { name: /View linked image/ })).toHaveAttribute('href', 'https://example.org/linked-image.png');
    await expect(reader.locator('input, button, textarea, select, [contenteditable], [data-texure-latex], script, iframe, img[src^="http"]')).toHaveCount(0);

    const notes = reader.locator('[role="doc-endnotes"] li');
    await expect(notes).toHaveCount(2);
    await expect(notes.first().locator('b i')).toHaveText('nested');
    await expect(notes.first().locator('math msup')).toHaveCount(1);
    await expect(notes.last()).toContainText('A different note');
    const refs = reader.locator('[role="doc-noteref"]');
    await expect(refs).toHaveText(['1', '1']);
    for (const [index, reference] of (await refs.all()).entries()) {
      const target = '#' + await notes.nth(index).getAttribute('id');
      const origin = '#' + await reference.getAttribute('id');
      await expect(reference).toHaveAccessibleName('Footnote 1');
      await reference.press('Enter');
      expect(new URL(reader.url()).hash).toBe(target);
      await expect(notes.nth(index)).toBeFocused();
      const back = notes.nth(index).locator('[role="doc-backlink"]');
      await expect(back).toHaveAccessibleName('Back to footnote reference 1');
      await back.press('Enter');
      expect(new URL(reader.url()).hash).toBe(origin);
      await expect(reference).toBeFocused();
    }
    expect(requests).toEqual([]);
  } finally {
    await offline.close();
  }
});
