import { test, expect } from '@playwright/test';
import { pathToFileURL } from 'node:url';
import { blockExternalRequests } from '../../support/documentJourney.js';

test('exports a keyboard-navigable standalone document that opens offline', async ({ page, context, browser, baseURL }, testInfo) => {
  await blockExternalRequests(page, context, baseURL);
  await page.goto(new URL('?mode=document', baseURL).href);
  const source = page.getByRole('textbox', { name: 'LaTeX source' });
  await source.fill('\\section{Results}\nValue $\\frac{1}{2}$.\n\n\\begin{lstlisting}\nprint("<result>")\n\\end{lstlisting}\n\n\\subsection{Notes}\nEnd.');
  await page.getByRole('button', { name: 'File menu' }).click();
  const nextDownload = page.waitForEvent('download');
  await page.getByRole('menuitem', { name: 'Export accessible HTML' }).press('Enter');
  const download = await nextDownload;
  expect(download.suggestedFilename()).toBe('Untitled.html');
  const artifact = testInfo.outputPath('document.html');
  await download.saveAs(artifact);
  const offline = await browser.newContext({ offline: true, viewport: { width: 360, height: 600 } });
  try {
    const reader = await offline.newPage();
    const requests = [];
    reader.on('request', req => { if (/^https?:/.test(req.url())) requests.push(req.url()); });
    await reader.goto(pathToFileURL(artifact).href);
    await expect(reader).toHaveTitle('Untitled');
    await expect(reader.getByRole('heading', { name: 'Results', level: 1 })).toBeVisible();
    await expect(reader.getByRole('heading', { name: 'Notes', level: 2 })).toBeVisible();
    await expect(reader.locator('math mfrac')).toHaveCount(1);
    await expect(reader.locator('pre > code')).toHaveText('print("<result>")');
    await reader.keyboard.press('Tab');
    await expect(reader.getByRole('link', { name: 'Skip to document' })).toBeFocused();
    await reader.getByRole('navigation', { name: 'Contents' }).getByRole('link', { name: 'Notes' }).press('Enter');
    await expect(reader).toHaveURL(/#section-2$/);
    expect(requests).toEqual([]);
  } finally {
    await offline.close();
  }
});
