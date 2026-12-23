import { test, expect } from '@playwright/test';
import { existsSync } from 'node:fs';
import { readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { inspectPdf } from '../../support/pdf.js';

const basePath = process.env.TEXURE_PAGES_BASE_PATH || '/Modern-LaTeX-Editor/';
const compilerPath = `${basePath}browser-compiler/busytex/`;
const distCompilerDir = path.resolve('dist', 'browser-compiler', 'busytex');
const compileTimeout = 8 * 60 * 1000;

const compilerServerPattern = /\/api\/(latexonline|rtex)\b|latexonline\.cc|rtex\.probably\.rocks|localhost:5001|127\.0\.0\.1:5001/i;

const brokenMacro = 'texureBrokenMacro';
const brokenSource = String.raw`\documentclass{article}
\begin{document}
Broken input \texureBrokenMacro{}
`;

const recoveredHeading = 'Texure Recovered Marker';
const recoveredSource = String.raw`\documentclass{article}
\usepackage{hyperref}
\begin{document}
\section{Texure Recovered Marker}
The source compiled again after a failure.
\end{document}`;

const network = new WeakMap();

test.beforeAll(() => {
  for (const name of ['busytex_pipeline.js', 'busytex_worker.js', 'busytex.js', 'busytex.wasm', 'texlive-recommended.data', 'texlive-recommended.js']) {
    expect(existsSync(path.join(distCompilerDir, name)), `dist BusyTeX asset ${name}; run the Pages build first`).toBe(true);
  }
});

test.beforeEach(async ({ page, context, baseURL }) => {
  const appOrigin = new URL(baseURL).origin;
  const log = { blocked: [], offBasePath: [], compilerServer: [], externalSuccess: [], sameOrigin: [], failedResponses: [], dialogs: [], downloads: [] };
  network.set(page, log);

  await context.route('**/*', async (route) => {
    const url = route.request().url();
    const target = new URL(url);
    if (compilerServerPattern.test(url)) log.compilerServer.push(url);
    if (target.origin === appOrigin && target.pathname.startsWith(basePath) && !compilerServerPattern.test(url)) {
      return route.continue();
    }
    if (target.origin === appOrigin) log.offBasePath.push(url);
    log.blocked.push(url);
    return route.abort('blockedbyclient');
  });
  await context.routeWebSocket(/.*/, async (socket) => {
    log.blocked.push(socket.url());
    await socket.close();
  });

  context.on('request', (request) => {
    const url = request.url();
    if (compilerServerPattern.test(url) && !log.compilerServer.includes(url)) log.compilerServer.push(url);
    if (url.startsWith(appOrigin)) log.sameOrigin.push(new URL(url).pathname);
  });
  context.on('requestfinished', (request) => {
    const url = request.url();
    if (/^https?:/.test(url) && !url.startsWith(appOrigin)) log.externalSuccess.push(url);
  });
  context.on('response', (response) => {
    if (response.url().startsWith(appOrigin) && response.status() >= 400) {
      log.failedResponses.push({ url: response.url(), status: response.status() });
    }
  });
  page.on('dialog', async (dialog) => {
    log.dialogs.push({ type: dialog.type(), message: dialog.message() });
    await dialog.accept();
  });
  page.on('download', (download) => log.downloads.push(download.suggestedFilename()));
});

test.afterEach(async ({ page }, testInfo) => {
  const log = network.get(page);
  const body = Buffer.from(JSON.stringify(log, null, 2));
  await testInfo.attach('network-and-dialogs', { body, contentType: 'application/json' });
  await writeFile(testInfo.outputPath('network-and-dialogs.json'), body);
});

test('Pages migrates an existing remote setting without downloading the compiler on load', async ({ page, baseURL }) => {
  const log = network.get(page);
  await page.addInitScript(() => localStorage.setItem('texure.compilerMode', 'remote'));
  await page.goto(new URL('?mode=document', baseURL).href);
  await page.getByRole('button', { name: 'File menu' }).click();
  await page.getByRole('menuitem', { name: /^Settings/ }).click();
  await expect(page.getByLabel('In-Browser WASM (Experimental)')).toBeChecked();
  await expect(page.getByText('Remote Server (latexonline.cc / RTEX)')).toHaveCount(0);
  expect(await page.evaluate(() => localStorage.getItem('texure.compilerMode'))).toBe('wasm');
  expect(log.compilerServer).toEqual([]);
  expect(log.sameOrigin.filter((pathname) => pathname.startsWith(compilerPath))).toEqual([]);
});

test('Pages renders equations with the bundled math renderer', async ({ page, baseURL }, testInfo) => {
  await page.goto(new URL('?mode=document', baseURL).href);
  const source = page.getByRole('textbox', { name: 'LaTeX source' });
  const visual = page.locator('.latex-render-visual-editor');
  await source.fill(String.raw`\begin{document}
Inline $a^2+b^2$.
\[\frac{1}{2}mv^2\]
\end{document}`);
  await expect(visual.locator('.math-inline .katex')).toBeVisible();
  await expect(visual.locator('.math-block .katex')).toBeVisible();
  await expect(visual.locator('.math-block math mfrac')).toHaveCount(1);
  await visual.locator('.math-inline').click();
  const editor = visual.locator('.math-inline input');
  await editor.fill(String.raw`\frac{2}{3}`);
  await expect(page.locator('body > div[style*="position: fixed"] .katex mfrac')).toHaveCount(1);
  await editor.press('Enter');
  await expect(visual.locator('.math-inline math mfrac')).toHaveCount(1);
  await expect(source).toHaveValue(/\\frac\{2\}\{3\}/);
  await page.evaluate(() => document.fonts.ready);
  const log = network.get(page);
  expect(log.sameOrigin.some((pathname) => /\/assets\/KaTeX_.+\.woff2?$/.test(pathname))).toBe(true);
  expect(log.blocked.filter((url) => /katex/i.test(url))).toEqual([]);
  expect(log.failedResponses).toEqual([]);
  await page.screenshot({ path: testInfo.outputPath('bundled-math.png'), fullPage: true });
});

test('built Pages artifact compiles and exports with the in-browser BusyTeX compiler', async ({ page, baseURL }, testInfo) => {
  const log = network.get(page);
  const source = page.getByRole('textbox', { name: 'LaTeX source', exact: true });
  const fileMenu = page.getByRole('button', { name: 'File menu' });
  const logDialogTitle = page.getByText('LaTeX Compiler Log', { exact: true });
  const logDialog = page.getByRole('dialog', { name: 'LaTeX Compiler Log' });
  const settings = page.getByRole('dialog', { name: 'Settings' });
  const showLogs = settings.getByRole('button', { name: 'Show logs' });
  const openLogsFromSettings = async () => {
    await fileMenu.click();
    await page.getByRole('menuitem', { name: /^Settings/ }).click();
    await showLogs.click();
  };
  const logBody = logDialog.locator('pre');
  const closeLog = () => logDialog.getByRole('button', { name: 'Close', exact: true }).last().click();

  const exportPdf = async (label) => {
    await fileMenu.click();
    const dialogsBefore = log.dialogs.length;
    const downloadEvent = page.waitForEvent('download', { timeout: compileTimeout });
    const dialogEvent = page.waitForEvent('dialog', { timeout: compileTimeout });
    downloadEvent.catch(() => {});
    dialogEvent.catch(() => {});
    await page.getByRole('menuitem', { name: /^Export PDF/ }).click();
    const outcome = await Promise.race([
      downloadEvent.then((download) => ({ download })),
      dialogEvent.then((dialog) => ({ alert: dialog.message() })),
    ]);
    expect(outcome.alert, `unexpected alert during ${label} export`).toBeUndefined();
    expect(log.dialogs.slice(dialogsBefore), `no alert during ${label} export`).toEqual([]);
    const { download } = outcome;
    const file = testInfo.outputPath(`${label}.pdf`);
    await download.saveAs(file);
    const buffer = await readFile(file);
    await page.screenshot({ path: testInfo.outputPath(`${label}-exported.png`), fullPage: true });
    return { name: download.suggestedFilename(), buffer, pdf: inspectPdf(buffer) };
  };

  await test.step('Load the app from the exact Pages subpath', async () => {
    const response = await page.goto(new URL('?mode=document', baseURL).href);
    expect(response?.status()).toBe(200);
    expect(new URL(page.url()).pathname).toBe(basePath);
    expect(await response.text()).toContain(`${basePath}assets/`);
    await expect(page).toHaveTitle('Modern LaTex');
    await expect(fileMenu).toBeVisible();
    await expect(source).toHaveValue(/Rich Text and Math Demo/);
    expect(await page.evaluate(() => window.crossOriginIsolated)).toBe(false);
    await page.screenshot({ path: testInfo.outputPath('loaded.png'), fullPage: true });
  });

  await test.step('Export the default document as a real PDF', async () => {
    await page.getByRole('button', { name: 'Rename document' }).click();
    await page.getByRole('textbox', { name: 'Document name' }).fill('Pages Research');
    await page.getByRole('textbox', { name: 'Document name' }).press('Enter');
    const result = await exportPdf('default');
    expect(result.name).toBe('Pages Research.pdf');
    expect(result.pdf.header).toBe('%PDF-');
    expect(result.pdf.size).toBeGreaterThan(2000);
    expect(result.pdf.size).toBeLessThan(20 * 1024 * 1024);
    expect(result.pdf.hasEof).toBe(true);
    expect(result.pdf.hasPage).toBe(true);
    expect(result.pdf.text).toContain('Rich Text and Math Demo');
  });

  await test.step('Broken source surfaces the LaTeX log instead of a PDF', async () => {
    await source.fill(brokenSource);
    await expect(source).toHaveValue(new RegExp(brokenMacro));
    const dialogsBefore = log.dialogs.length;
    const downloadsBefore = log.downloads.length;
    await fileMenu.click();
    await page.getByRole('menuitem', { name: /^Export PDF/ }).click();
    await expect.poll(() => log.dialogs.length, { timeout: compileTimeout, message: 'export failure alert' }).toBeGreaterThan(dialogsBefore);
    expect(log.dialogs.at(-1).message).toMatch(/fail|error/i);
    await expect(logDialogTitle).toBeVisible();
    await expect(logBody).toContainText(brokenMacro, { timeout: compileTimeout });
    await expect(logBody).toContainText(/Undefined control sequence|Emergency stop|no legal \\end found/);
    expect(log.downloads.length, 'broken source must not download a PDF').toBe(downloadsBefore);
    await page.screenshot({ path: testInfo.outputPath('broken-log.png'), fullPage: true });
    await closeLog();
    await expect(logDialogTitle).toBeHidden();
  });

  await test.step('Valid source compiles again without stale output', async () => {
    await source.fill(recoveredSource);
    await expect(source).toHaveValue(new RegExp(recoveredHeading));
    const result = await exportPdf('recovered');
    expect(result.pdf.header).toBe('%PDF-');
    expect(result.pdf.size).toBeGreaterThan(2000);
    expect(result.pdf.hasEof).toBe(true);
    expect(result.pdf.text).toContain(recoveredHeading);
    expect(result.pdf.text).not.toContain('Rich Text and Math Demo');

    await openLogsFromSettings();
    await expect(logDialogTitle).toBeVisible();
    await expect(logBody).not.toContainText(brokenMacro, { timeout: compileTimeout });
    await page.screenshot({ path: testInfo.outputPath('recovered-log.png'), fullPage: true });
    await page.keyboard.press('Escape');
    await expect(logDialog).toHaveCount(0);
    await expect(showLogs).toBeFocused();
    await settings.getByRole('button', { name: 'Done' }).click();
    await expect(fileMenu).toBeFocused();
  });

  await test.step('Only local base-path assets were fetched', async () => {
    expect(log.compilerServer, 'compiler server requests').toEqual([]);
    expect(log.externalSuccess, 'successful external requests').toEqual([]);
    expect(log.offBasePath, 'same-origin requests outside the base path').toEqual([]);
    expect(log.sameOrigin.every((pathname) => pathname.startsWith(basePath))).toBe(true);
    const compilerAssets = log.sameOrigin.filter((pathname) => pathname.startsWith(compilerPath));
    expect(compilerAssets.length, `requests under ${compilerPath}`).toBeGreaterThan(0);
    expect(log.failedResponses.filter(({ url }) => new URL(url).pathname.startsWith(compilerPath)), 'failed BusyTeX asset responses').toEqual([]);
    expect(log.sameOrigin.some((pathname) => pathname.startsWith(`${basePath}assets/`))).toBe(true);
  });
});
