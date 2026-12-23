import { test, expect } from '@playwright/test';
import fc from 'fast-check';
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
  await page.goto(new URL('?mode=document', baseURL).href);
  await expect(page).toHaveTitle('Texure');
  await expect(page.getByRole('button', { name: 'File menu' })).toBeVisible();
  await expect(page.getByRole('button', { name: 'Split', exact: true })).toBeVisible();
  await expect(page.getByRole('textbox', { name: 'LaTeX source', exact: true })).toHaveValue(/Rich Text and Math Demo/);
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
  const source = page.getByRole('textbox', { name: 'LaTeX source', exact: true });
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

test('editor views are centered in the header on desktop and mobile', async ({ page }, testInfo) => {
  const header = page.getByRole('banner');
  const source = header.getByRole('button', { name: 'Source', exact: true });
  const split = header.getByRole('button', { name: 'Split', exact: true });
  const visual = header.getByRole('button', { name: 'Visual', exact: true });
  const history = header.getByRole('button', { name: 'Version history' });
  const title = header.getByRole('button', { name: 'Rename document' });

  await title.click();
  const name = header.getByRole('textbox', { name: 'Document name' });
  await name.fill('A long document name that should not shift the view controls to the right');
  await name.press('Enter');

  for (const width of [1440, 640, 375]) {
    await page.setViewportSize({ width, height: 900 });
    const [bar, first, middle, last, right, left] = await Promise.all(
      [header, source, split, visual, history, title].map((item) => item.boundingBox()),
    );
    const center = (first.x + last.x + last.width) / 2;
    expect(Math.abs(center - (bar.x + bar.width / 2))).toBeLessThanOrEqual(1);
    expect(middle.y).toBe(first.y);
    expect(last.y).toBe(first.y);
    expect(right.x + right.width / 2).toBeGreaterThan(bar.x + bar.width / 2);
    if (width < 640) {
      expect(first.y).toBeGreaterThanOrEqual(right.y + right.height);
      expect(first.y).toBeGreaterThanOrEqual(left.y + left.height);
    } else {
      expect(left.x + left.width).toBeLessThan(first.x);
      expect(last.x + last.width).toBeLessThan(right.x);
    }
    await page.screenshot({ path: testInfo.outputPath('header-' + width + '.png'), clip: bar });
  }

  await source.click();
  await expect(source).toHaveAttribute('aria-pressed', 'true');
  await visual.click();
  await expect(visual).toHaveAttribute('aria-pressed', 'true');
  await split.click();
  await expect(split).toHaveAttribute('aria-pressed', 'true');
});

test('File menu exposes document and project actions and Settings remembers the autosave checkbox', async ({ page }, testInfo) => {
  const openMenu = () => page.getByRole('button', { name: 'File menu' }).click();
  const menu = page.getByRole('menu');
  const settings = page.getByRole('dialog', { name: 'Settings' });
  const autosave = settings.getByRole('checkbox', { name: 'Autosave' });
  const openSettings = async () => {
    await openMenu();
    await menu.getByRole('menuitem', { name: /^Settings/ }).click();
  };

  await openMenu();
  const items = menu.getByRole('menuitem');
  const labels = ['Open', 'Save', 'Export PDF', 'Export accessible HTML', 'Project mode', 'Project bibliography', 'Settings'];
  await expect(items).toHaveCount(labels.length);
  for (const [index, label] of labels.entries()) await expect(items.nth(index)).toContainText(label);
  await page.screenshot({ path: testInfo.outputPath('file-menu.png') });
  await menu.getByRole('menuitem', { name: /^Settings/ }).click();

  await expect(autosave).toBeChecked();
  await expect(settings.getByRole('button', { name: 'Show logs' })).toBeVisible();
  await page.screenshot({ path: testInfo.outputPath('settings.png') });
  await autosave.click();
  await expect(autosave).not.toBeChecked();
  await settings.getByRole('button', { name: 'Done' }).click();
  await expect(page.getByText('Autosave off')).toBeVisible();

  await page.reload();
  await expect(page.getByText('Autosave off')).toBeVisible();
  await openSettings();
  await expect(autosave).not.toBeChecked();
  await autosave.click();
  await expect(autosave).toBeChecked();
  await settings.getByRole('button', { name: 'Done' }).click();
  await expect(page.getByText('Autosaved on this browser')).toBeVisible();
});

test('source syntax colors stay aligned while editing and scrolling', async ({ page }, testInfo) => {
  const source = page.getByRole('textbox', { name: 'LaTeX source' });
  const highlight = page.locator('.source-editor__highlight');
  const sample = String.raw`\documentclass{article}
\begin{document}
\section{Source colors} % notes: \notACommand
Text with $a+b$ and \verb|<example>|.
\end{document}`;

  await test.step('Edit real LaTeX and inspect the highlighted source', async () => {
    await source.fill(sample);
    await expect(highlight.locator('.source-token--command').filter({ hasText: /^\\section$/ })).toHaveCSS('color', 'rgb(147, 197, 253)');
    await expect(highlight.locator('.source-token--environment').first()).toHaveText('document');
    await expect(highlight.locator('.source-token--comment')).toHaveText('% notes: \\notACommand');
    await expect(highlight.locator('.source-token--math')).toHaveText('$a+b$');
    await expect(highlight.locator('.source-token--literal')).toHaveText('\\verb|<example>|');
    await expect(highlight.locator('example')).toHaveCount(0);
    await expect(source).toHaveValue(sample);
    await page.screenshot({ path: testInfo.outputPath('source-colors.png'), fullPage: true });
  });

  await test.step('Scroll wrapped lines with the keyboard and try forced colors', async () => {
    await page.setViewportSize({ width: 760, height: 600 });
    const longSource = Array.from({ length: 50 }, () => '\t\\textbf{' + 'wrapped text '.repeat(10) + '} ' + 'x'.repeat(100)).join('\n');
    await source.fill(longSource + '\n');
    await source.press('ControlOrMeta+End');
    await source.pressSequentially('Last line');
    await expect(source).toHaveValue(longSource + '\nLast line');
    await expect.poll(() => source.evaluate((input) => {
      const painted = input.previousElementSibling;
      return input.scrollTop > 0 && painted.scrollTop === input.scrollTop && painted.scrollHeight === input.scrollHeight;
    })).toBe(true);
    await page.screenshot({ path: testInfo.outputPath('source-scrolled.png'), fullPage: true });
    await source.press('Shift+Tab');
    await expect(highlight).not.toBeFocused();
    await page.emulateMedia({ forcedColors: 'active' });
    await expect(highlight).toBeHidden();
    await expect(source).not.toHaveCSS('color', 'rgba(0, 0, 0, 0)');
  });
});

test('source syntax colors match the textarea for generated documents', async ({ page }, testInfo) => {
  await page.evaluate(() => { window.showOpenFilePicker = undefined; });
  const input = page.getByRole('textbox', { name: 'LaTeX source' });
  const highlight = page.locator('.source-editor__highlight');
  const cases = fc.record({
    width: fc.integer({ min: 420, max: 1050 }),
    endings: fc.array(fc.constantFrom('\n', '\r\n', '\r'), { minLength: 3, maxLength: 6 }),
    lines: fc.array(fc.constantFrom(
      '\t\\textbf{Wrapped words in the left pane.} '.repeat(5),
      '日本語 café 🧪 '.repeat(8),
      String.raw`$x$ and $\alpha$ or \[z\] % escaped \$`,
      'A'.repeat(150) + '\t end  ',
      '',
    ), { minLength: 25, maxLength: 32 }),
  });
  const generated = fc.sample(cases, { seed: 20261221, numRuns: 12 });
  await page.addStyleTag({ content: '.source-editor *::-webkit-scrollbar { width: 16px; }' });

  for (const [index, { width, endings, lines }] of generated.entries()) {
    await test.step(`Open generated document ${index + 1} of ${generated.length}`, async () => {
      await page.setViewportSize({ width, height: 600 });
      const markedLines = ['\\section{Fuzz sample}', '\\' + 'a'.repeat(150), '$' + 'x'.repeat(150) + '$', ...lines, '\\textbf{End marker}'];
      const raw = markedLines.map((line, i) => line + endings[i % endings.length]).join('');
      const visible = raw.replace(/\r\n?/g, '\n');
      await page.getByRole('button', { name: 'File menu' }).click();
      const [chooser] = await Promise.all([
        page.waitForEvent('filechooser'),
        page.getByRole('menuitem', { name: /^Open/ }).click(),
      ]);
      await chooser.setFiles({ name: 'generated.tex', mimeType: 'text/plain', buffer: Buffer.from(raw) });
      await expect(input).toHaveValue(visible);
      const readLayers = () => input.evaluate((field) => {
        const mirror = field.previousElementSibling;
        return {
          sameText: mirror.textContent === field.value + (field.value.endsWith('\n') ? '\u200b' : ''),
          viewportWidthDelta: mirror.clientWidth - field.clientWidth,
          contentHeightDelta: mirror.scrollHeight - field.scrollHeight,
          scrollDelta: mirror.scrollTop - field.scrollTop,
        };
      });
      const match = { sameText: true, viewportWidthDelta: 0, contentHeightDelta: 0, scrollDelta: 0 };
      await expect.poll(readLayers).toEqual(match);
      if (index === 0) {
        await page.getByRole('button', { name: 'File menu' }).click();
        const [download] = await Promise.all([
          page.waitForEvent('download'),
          page.getByRole('menuitem', { name: /^Save\b/ }).click(),
        ]);
        expect(await readFile(await download.path(), 'utf8')).toBe(raw);
      }
      await input.evaluate(field => field.setSelectionRange(field.value.length, field.value.length));
      await input.pressSequentially('End');
      await expect(input).toHaveValue(visible + 'End');
      await expect.poll(readLayers).toEqual(match);
      await expect.poll(() => input.evaluate((field) => field.scrollTop)).toBeGreaterThan(0);
      await expect(highlight.locator('.source-token--command').filter({ hasText: /^\\section$/ })).toHaveCount(1);
    });
  }
  await page.screenshot({ path: testInfo.outputPath('generated-source.png'), fullPage: true });
});

test('Save downloads the edited source', async ({ page }, testInfo) => {
  const source = page.getByRole('textbox', { name: 'LaTeX source', exact: true });
  await source.fill(documentText);
  await page.getByRole('button', { name: 'File menu' }).click();
  await expect(page.getByRole('menuitem', { name: /^Save\b/ })).toBeVisible();
  await page.screenshot({ path: testInfo.outputPath('save-action.png'), fullPage: true });
  const [download] = await Promise.all([
    page.waitForEvent('download'),
    page.getByRole('menuitem', { name: /^Save\b/ }).click(),
  ]);
  expect(download.suggestedFilename()).toBe('Untitled.tex');
  expect(await readFile(await download.path(), 'utf8')).toBe(documentText);
  await download.saveAs(testInfo.outputPath('document.tex'));
});

test('compiler choices saved by older versions compile in the browser and contact nobody', async ({ page }, testInfo) => {
  test.setTimeout(5 * 60 * 1000);
  for (const mode of ['local', 'remote']) {
    await page.evaluate((saved) => {
      localStorage.setItem('texure.compilerMode', saved);
      localStorage.setItem('texure.localCompilerUrl', 'http://127.0.0.1:5001');
    }, mode);
    await page.reload();
    await page.getByRole('button', { name: 'File menu' }).click();
    await page.getByRole('menuitem', { name: /^Settings/ }).click();
    const settings = page.getByRole('dialog', { name: 'Settings' });
    await expect(settings.getByRole('region', { name: 'Compilation Engine' })).toContainText('In-Browser WASM');
    await expect(settings.getByRole('link', { name: 'Licenses and source' })).toBeVisible();
    await expect(settings.getByRole('radio')).toHaveCount(0);
    await expect(settings).not.toContainText(/Remote Server|Local Compiler/);
    await page.screenshot({ path: testInfo.outputPath(`settings-${mode}.png`), fullPage: true });
    await settings.getByRole('button', { name: 'Done', exact: true }).click();

    await page.getByRole('button', { name: 'File menu' }).click();
    const [download] = await Promise.all([
      page.waitForEvent('download', { timeout: 2 * 60 * 1000 }),
      page.getByRole('menuitem', { name: /^Export PDF/ }).click(),
    ]);
    expect(inspectPdf(await readFile(await download.path())).text).toContain('Rich Text and Math Demo');
  }
  expect(blockedRequests.get(page)).toEqual([]);
});

test('insert inline code from the ribbon', async ({ page }, testInfo) => {
  const source = page.getByRole('textbox', { name: 'LaTeX source', exact: true });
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
    const dialog = page.locator('div.fixed').filter({ has: page.getByText('LaTeX Compiler Log', { exact: true }) });
    const log = await dialog.locator('pre').innerText();
    await testInfo.attach('compiler-log', { body: log, contentType: 'text/plain' });
    throw new Error(`${outcome.alert}\n${log}\nBlocked requests: ${blocked.map((url) => new URL(url).pathname).join(', ')}`);
  }
  expect(outcome.download.suggestedFilename()).toBe('Untitled.pdf');
  const exportedPath = testInfo.outputPath('local-export.pdf');
  await outcome.download.saveAs(exportedPath);
  const pdf = inspectPdf(await readFile(exportedPath));
  expect(pdf.header).toBe('%PDF-');
  expect(pdf.size).toBeGreaterThan(2000);
  expect(pdf.hasEof).toBe(true);
  expect(pdf.hasPage).toBe(true);
  expect(pdf.text).toContain('Rich Text and Math Demo');
  expect(assets).toContainEqual({ path: '/browser-compiler/busytex/texlive-recommended.data', status: 200 });
  expect(blocked.filter((url) => /\/api\/|latexonline\.cc|rtex\.probably\.rocks/i.test(url))).toEqual([]);
});
