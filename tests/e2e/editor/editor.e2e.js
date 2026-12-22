import { test, expect } from '@playwright/test';
import { readFile, writeFile } from 'node:fs/promises';
import { inspectPdf } from '../../support/pdf.js';

const documentText = String.raw`\documentclass{article}
\usepackage{xcolor}
\begin{document}
\section{Verification Heading}
Original content.
\end{document}`;

// Block nonlocal requests and the Vite compiler proxy, including requests made
// after navigation. The request list is attached after each complete journey.
const blockedRequests = new WeakMap();
test.beforeEach(async ({ page, context, baseURL }, testInfo) => {
  const allowedOrigin = new URL(baseURL).origin;
  const blocked = [];
  blockedRequests.set(page, blocked);
  await context.route('**/*', async (route) => {
    const url = route.request().url();
    const target = new URL(url);
    if (target.origin === allowedOrigin && !target.pathname.startsWith('/api/')) return route.continue();
    blocked.push(url);
    return route.abort('blockedbyclient');
  });
  await context.routeWebSocket(/.*/, async (socket) => {
    const target = new URL(socket.url());
    if (target.protocol === 'ws:' && target.hostname === '127.0.0.1' && target.port === new URL(baseURL).port) {
      socket.connectToServer();
      return;
    }
    blocked.push(socket.url());
    await socket.close();
  });
  await page.goto('/');
  await expect(page).toHaveTitle('Modern LaTex');
  await expect(page.getByRole('button', { name: 'File menu' })).toBeVisible();
  await expect(page.getByRole('button', { name: 'Split', exact: true })).toBeVisible();
  await expect(page.locator('textarea[spellcheck="false"]')).toHaveValue(/Rich Text and Math Demo/);
  await expect(page.locator('.latex-render-visual-editor[contenteditable="true"]')).toBeVisible();
  await page.screenshot({ path: testInfo.outputPath('before.png'), fullPage: true });
  testInfo.annotations.push({ type: 'network', description: 'Only the owned Vite origin is allowed; CDN and compiler requests are blocked.' });
});

test.afterEach(async ({ page }, testInfo) => {
  const body = Buffer.from(JSON.stringify(blockedRequests.get(page) || [], null, 2));
  await testInfo.attach('blocked-requests', { body, contentType: 'application/json' });
  await writeFile(testInfo.outputPath('blocked-requests.json'), body);
});

test('source and visual edits stay synchronized across views', async ({ page }, testInfo) => {
  const source = page.locator('textarea[spellcheck="false"]');
  const visual = page.locator('.latex-render-visual-editor[contenteditable="true"]');

  await test.step('Edit source and observe the visual document', async () => {
    await source.fill(documentText);
    await expect(visual.getByText('Verification Heading', { exact: true })).toBeVisible();
    await expect(visual).toContainText('Original content.');
    await page.screenshot({ path: testInfo.outputPath('source-to-visual.png'), fullPage: true });
  });

  await test.step('Type in the visual editor and inspect source', async () => {
    await visual.click();
    await visual.press('ControlOrMeta+End');
    await visual.pressSequentially(' Visual marker');
    await expect(visual).toContainText('Visual marker');
    await expect(source).toHaveValue(/Visual marker/);
    await expect(source).toHaveValue(/\\documentclass\{article\}/);
    await expect(source).toHaveValue(/\\usepackage\{xcolor\}/);
    await expect(source).toHaveValue(/\\begin\{document\}/);
    await expect(source).toHaveValue(/Verification Heading/);
    await expect(source).toHaveValue(/Original content\./);
    await expect(source).toHaveValue(/\\end\{document\}/);
  });

  await test.step('Switch views and confirm edits persist', async () => {
    await page.getByRole('button', { name: 'Source', exact: true }).click();
    await expect(source).toHaveValue(/Visual marker/);
    await page.getByRole('button', { name: 'Split', exact: true }).click();
    await expect(visual).toContainText('Visual marker');
    await expect(visual).toContainText('Verification Heading');
    await expect(visual).toContainText('Original content.');
    await page.screenshot({ path: testInfo.outputPath('after.png'), fullPage: true });
  });
});

test('Save downloads the edited source', async ({ page }, testInfo) => {
  const source = page.locator('textarea[spellcheck="false"]');
  await source.fill(documentText);
  await page.getByRole('button', { name: 'File menu' }).click();
  await expect(page.getByRole('menuitem', { name: /^Save\b/ })).toBeVisible();
  await page.screenshot({ path: testInfo.outputPath('save-action.png'), fullPage: true });
  const [download] = await Promise.all([
    page.waitForEvent('download'),
    page.getByRole('menuitem', { name: /^Save\b/ }).click(),
  ]);
  expect(download.suggestedFilename()).toBe('document.tex');
  expect(await readFile(await download.path(), 'utf8')).toBe(documentText);
  await download.saveAs(testInfo.outputPath('document.tex'));
});

test('compiler settings persist after reload', async ({ page }, testInfo) => {
  const openSettings = async () => {
    await page.getByRole('button', { name: 'File menu' }).click();
    await page.getByRole('menuitem', { name: /^Settings/ }).click();
  };
  await openSettings();
  const wasm = page.getByLabel('In-Browser WASM (Experimental)');
  const remote = page.getByRole('radio', { name: /Remote Server/ });
  await expect(wasm).toBeChecked();
  await remote.check();
  await expect(remote).toBeChecked();
  await page.screenshot({ path: testInfo.outputPath('settings-action.png'), fullPage: true });
  await page.getByRole('button', { name: 'Done', exact: true }).click();
  await page.reload();
  await openSettings();
  await expect(remote).toBeChecked();
  await page.screenshot({ path: testInfo.outputPath('settings-reloaded.png'), fullPage: true });
});

test('insert inline code from the ribbon', async ({ page }, testInfo) => {
  const source = page.locator('textarea[spellcheck="false"]');
  const visual = page.locator('.latex-render-visual-editor[contenteditable="true"]');
  await source.fill(documentText);
  await expect(visual).toContainText('Original content.');
  await visual.click();
  await visual.press('ControlOrMeta+End');
  await page.getByRole('tab', { name: 'Insert', exact: true }).click();
  await page.getByRole('button', { name: 'Inline Code', exact: true }).click();
  await page.screenshot({ path: testInfo.outputPath('insert-code-action.png'), fullPage: true });
  await visual.pressSequentially('proofCode');
  await expect(visual.locator('code')).toContainText('proofCode');
  await expect(source).toHaveValue(/\\texttt\{proofCode\}/);
  await page.screenshot({ path: testInfo.outputPath('insert-code-result.png'), fullPage: true });
});

test('local dev exports a real PDF with default settings and no compiler service', async ({ page, context }, testInfo) => {
  test.setTimeout(5 * 60 * 1000);
  const blocked = blockedRequests.get(page);
  const assets = [];
  context.on('response', (response) => {
    if (new URL(response.url()).pathname.startsWith('/browser-compiler/')) {
      assets.push({ path: new URL(response.url()).pathname, status: response.status() });
    }
  });
  page.on('dialog', (dialog) => dialog.dismiss());
  const downloadEvent = page.waitForEvent('download');
  const alertEvent = page.waitForEvent('dialog');
  downloadEvent.catch(() => {});
  alertEvent.catch(() => {});
  await page.getByRole('button', { name: 'File menu' }).click();
  await page.getByRole('menuitem', { name: /^Export PDF/ }).click();
  const outcome = await Promise.race([
    downloadEvent.then((download) => ({ download })),
    alertEvent.then((dialog) => ({ alert: dialog.message() })),
  ]);
  if (outcome.alert) {
    const log = await page.locator('pre').filter({ visible: true }).innerText();
    await testInfo.attach('compiler-log', { body: log, contentType: 'text/plain' });
    throw new Error(`${outcome.alert}\n${log}\nBlocked requests: ${blocked.map((url) => new URL(url).pathname).join(', ')}`);
  }
  expect(outcome.download.suggestedFilename()).toBe('document.pdf');
  const exportedPath = testInfo.outputPath('local-export.pdf');
  await outcome.download.saveAs(exportedPath);
  const pdf = inspectPdf(await readFile(exportedPath));
  expect(pdf.header).toBe('%PDF-');
  expect(pdf.size).toBeGreaterThan(2000);
  expect(pdf.hasEof).toBe(true);
  expect(pdf.hasPage).toBe(true);
  expect(pdf.text).toContain('Rich Text and Math Demo');
  expect(assets).toContainEqual({ path: '/browser-compiler/busytex/texlive-recommended.data', status: 200 });
  expect(blocked.filter((url) => /\/api\/|localhost:5001|latexonline\.cc|rtex\.probably\.rocks/i.test(url))).toEqual([]);
});
