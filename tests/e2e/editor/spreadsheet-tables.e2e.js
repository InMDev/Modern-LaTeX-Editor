import { test, expect } from '@playwright/test';
import { readFile } from 'node:fs/promises';
import { blockExternalRequests } from '../../support/documentJourney.js';
import { editor, source, doc, caretAfter, rebuildVisual } from '../../support/wysiwygInsert.js';
import { pdfLines } from '../../support/pdf.js';

async function paste(page, plain, html) {
  await page.evaluate(async ({ plain, html }) => {
    const data = { 'text/plain': new Blob([plain], { type: 'text/plain' }) };
    if (html) data['text/html'] = new Blob([html], { type: 'text/html' });
    await navigator.clipboard.write([new ClipboardItem(data)]);
  }, { plain, html });
  await page.keyboard.press('ControlOrMeta+v');
}

test.beforeEach(async ({ page, context, baseURL }) => {
  await blockExternalRequests(page, context, baseURL);
  await context.grantPermissions(['clipboard-read', 'clipboard-write']);
  await page.goto(new URL('?mode=document', baseURL).href);
  await source(page).fill(doc('BeforeAfter'));
  await expect(editor(page)).toHaveText('BeforeAfter');
  await caretAfter(page, 'Before');
});

test('spreadsheet clipboard grid edits, tab navigation, source rebuild and real PDF keep the cells', async ({ page }, testInfo) => {
  await paste(page, 'R&D\tSales\r\n12%\tZeta');
  const grid = page.getByRole('table', { name: 'Spreadsheet table' });
  const field = (name) => grid.getByRole('textbox', { name });
  const first = field('Row 1, column 1');
  const second = field('Row 1, column 2');
  const third = field('Row 2, column 1');
  await expect(first).toBeFocused();
  await first.press('Tab');
  await expect(second).toBeFocused();
  await page.keyboard.insertText('Budget');
  await second.press('Tab');
  await expect(third).toBeFocused();
  await third.press('Shift+Tab');
  await expect(second).toBeFocused();
  const latex = String.raw`\begin{tabular}{ll}
{R\&D} & {Budget} \\
{12\%} & {Zeta} \\
\end{tabular}`;
  expect(await source(page).inputValue()).toContain(latex);
  await rebuildVisual(page);
  await expect(first).toHaveValue('R&D');
  await expect(third).toHaveValue('12%');
  await expect(grid.locator('tr')).toHaveCount(2);
  const download = page.waitForEvent('download');
  await page.getByRole('button', { name: 'File menu' }).click();
  await page.getByRole('menuitem', { name: /^Export PDF/ }).click();
  const artifact = testInfo.outputPath('table.pdf');
  await (await download).saveAs(artifact);
  const lines = pdfLines(await readFile(artifact));
  const rows = lines.filter(line => ['R&DBudget', '12%Zeta'].includes(line.text));
  expect(rows.map(line => line.text)).toEqual(['R&DBudget', '12%Zeta']);
  expect(rows[0].x).toBeCloseTo(rows[1].x, 1);
  expect(rows[0].y).toBeGreaterThan(rows[1].y);
  expect(lines.map(line => line.text)).toEqual(expect.arrayContaining(['Before', 'After']));
});

test('a Sheets-style HTML table pastes literal values and supports undo from a cell', async ({ page }) => {
  await paste(page, '=A1\t<>', '<table><tbody><tr><td><b>=A1</b></td><td>&lt;&gt;</td></tr></tbody></table>');
  const first = page.getByRole('textbox', { name: 'Row 1, column 1' });
  await expect(first).toHaveValue('=A1');
  await first.fill('changed');
  await first.press('ControlOrMeta+z');
  await expect(first).toHaveValue('=A1');
  await first.press('ControlOrMeta+z');
  await expect(editor(page).getByRole('table')).toHaveCount(0);
  await expect(source(page)).toHaveValue(doc('BeforeAfter'));
});

test('Tab leaves each edge and multiline cell text survives editing and reopening', async ({ page }) => {
  await paste(page, 'a\tb');
  const left = page.getByRole('textbox', { name: 'Row 1, column 1' });
  const right = page.getByRole('textbox', { name: 'Row 1, column 2' });
  await left.fill('\nfirst\nsecond');
  await rebuildVisual(page);
  await expect(left).toHaveValue('\nfirst\nsecond');
  await left.press('Shift+Tab');
  await expect(editor(page)).toBeFocused();
  await page.keyboard.insertText('LeftMarker');
  await right.press('Tab');
  await expect(editor(page)).toBeFocused();
  await page.keyboard.insertText('RightMarker');
  await expect(source(page)).toHaveValue(/Before[\s\S]*LeftMarker[\s\S]*\\begin\{tabular\}[\s\S]*\\end\{tabular\}[\s\S]*RightMarker[\s\S]*After/);
});

test('ordinary multiline paste stays text and TSV pasted inside a code block stays literal', async ({ page }) => {
  await paste(page, 'plain text\nnext line');
  await expect(editor(page).getByRole('table')).toHaveCount(0);
  await expect(source(page)).toHaveValue(/plain text\s+next line/);
  await source(page).fill(doc(String.raw`An inline \texttt{snippet} here.`));
  await expect(editor(page).locator('code')).toHaveText('snippet');
  await caretAfter(page, 'snippet');
  await paste(page, 'one\ttwo');
  await expect(editor(page).getByRole('table')).toHaveCount(0);
  await source(page).fill(doc(String.raw`\begin{lstlisting}
code
\end{lstlisting}`));
  const code = editor(page).getByRole('textbox', { name: 'Code', exact: true });
  await code.focus();
  await code.evaluate(el => el.select());
  await paste(page, 'a\tb\nc\td');
  await expect(code).toHaveValue('a\tb\nc\td');
  await expect(editor(page).getByRole('table')).toHaveCount(0);
});
