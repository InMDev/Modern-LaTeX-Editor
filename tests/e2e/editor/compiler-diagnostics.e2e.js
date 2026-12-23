import { test, expect } from '@playwright/test';
import { blockExternalRequests } from '../../support/documentJourney.js';

test('a real compile error links to its source after PDF preparation and clears on repair', async ({ page, context, baseURL }) => {
  test.setTimeout(180000);
  await blockExternalRequests(page, context, baseURL);
  await page.goto(new URL('?mode=document', baseURL).href);
  const source = page.getByRole('textbox', { name: 'LaTeX source', exact: true });
  const broken = [
    '\\documentclass{article}', '\\begin{document}', '\\begin{lstlisting}',
    'example', '\\end{lstlisting}', 'Before', '\\MissingTexureMacro', 'After', '\\end{document}',
  ].join('\n');
  await source.fill(broken);
  await page.getByRole('button', { name: 'Visual', exact: true }).click();
  const openLogs = async () => {
    await page.getByRole('button', { name: 'File menu' }).click();
    await page.getByRole('menuitem', { name: /^Settings/ }).click();
    await page.getByRole('button', { name: 'Show logs' }).click();
  };
  await openLogs();
  const dialog = page.getByRole('dialog', { name: 'LaTeX Compiler Log' });
  await expect(dialog.locator('pre')).toContainText('MissingTexureMacro', { timeout: 120000 });
  const item = dialog.getByRole('list', { name: 'Compiler diagnostics' }).getByRole('listitem').filter({ hasText: 'Undefined control sequence' }).first();
  await expect(item).toContainText('command spelling');
  await item.getByRole('button', { name: 'Go to line 7', exact: true }).click();
  await expect(dialog).toBeHidden();
  await expect(source).toBeFocused();
  expect(await source.evaluate(el => el.value.slice(el.selectionStart, el.selectionEnd))).toBe('\\MissingTexureMacro');
  await expect.poll(() => page.evaluate(() => CSS.highlights.get('texure-compiler-error')?.size ?? 0)).toBeGreaterThan(0);
  await source.press('Backspace');
  await expect(source).toHaveValue(broken.replace('\\MissingTexureMacro', ''));
  await expect.poll(() => page.evaluate(() => CSS.highlights.get('texure-compiler-error')?.size ?? 0)).toBe(0);
  await openLogs();
  await expect(dialog.locator('pre')).toContainText(/Output written|Compiled successfully/i, { timeout: 120000 });
  await expect(dialog.getByRole('button', { name: 'Go to line 7', exact: true })).toHaveCount(0);
});

test('a box warning jumps to its own paragraph and included-file errors stay unlinked', async ({ page, context, baseURL }) => {
  await blockExternalRequests(page, context, baseURL);
  await page.addInitScript(() => {
    localStorage.setItem('texure.compilerMode', 'local');
    localStorage.setItem('texure.localCompilerUrl', location.origin + '/test-compiler');
  });
  // Model a local compiler response; the browser-compiler test above runs pdfLaTeX itself.
  await page.route('**/test-compiler/compile', route => route.fulfill({
    json: { status: 'failure', log: './document.tex:2: Overfull \\hbox at lines 2--3\n./chapters/other.tex:17: Missing $ inserted.' },
  }));
  await page.goto(new URL('?mode=document', baseURL).href);
  const source = page.getByRole('textbox', { name: 'LaTeX source', exact: true });
  await source.fill('A header\nLong paragraph\nAn untouched line');
  await page.getByRole('button', { name: 'File menu' }).click();
  await page.getByRole('menuitem', { name: /^Settings/ }).click();
  await page.getByRole('button', { name: 'Show logs' }).click();
  const dialog = page.getByRole('dialog', { name: 'LaTeX Compiler Log' });
  const list = dialog.getByRole('list', { name: 'Compiler diagnostics' });
  await expect(list.getByRole('listitem')).toHaveCount(2);
  await expect(list.getByRole('listitem').last()).toContainText('other.tex');
  await expect(list.getByRole('listitem').last().getByRole('button')).toHaveCount(0);
  await list.getByRole('button', { name: 'Go to line 2' }).click();
  await expect(source).toBeFocused();
  expect(await source.evaluate(el => el.value.slice(el.selectionStart, el.selectionEnd))).toBe('Long paragraph');
});
