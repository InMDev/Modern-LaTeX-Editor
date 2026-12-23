import { test, expect } from '@playwright/test';
import { readFile, writeFile } from 'node:fs/promises';
import { blockExternalRequests } from '../../support/documentJourney.js';
import { inspectPdf, pdfLines } from '../../support/pdf.js';
import { editor, source, selectText, rebuildVisual } from '../../support/wysiwygInsert.js';

const document = String.raw`\documentclass{article}
\usepackage{siunitx}
\begin{document}
Distance \SI{5}{\meter} and count \num{42}.

Speed $v = \qty{12.50}{\kilo\metre\per\second}$.

The package also rounds \num[round-mode=places,round-precision=1]{7.864}.

Editable neighbor.
\end{document}`;

test.beforeEach(async ({ page, context, baseURL }) => {
  await blockExternalRequests(page, context, baseURL);
  await page.goto(new URL('?mode=document', baseURL).href);
  await source(page).fill(document);
});

test('siunitx native package typesets quantities, numbers and rounding in the exported browser PDF', async ({ page }, testInfo) => {
  test.setTimeout(120_000);
  await page.getByRole('button', { name: 'File menu' }).click();
  const download = page.waitForEvent('download');
  await page.getByRole('menuitem', { name: /^Export PDF/ }).click();
  const output = testInfo.outputPath('siunitx.pdf');
  await (await download).saveAs(output);
  const pdf = await readFile(output);
  expect(inspectPdf(pdf).hasPage).toBe(true);
  const text = pdfLines(pdf).map(line => line.text).join('').replaceAll(' ', '');
  await writeFile(testInfo.outputPath('pdf-lines.txt'), text);
  expect(text).toContain('Distance5mandcount42');
  // In pdfTeX's math italic font, code 0x3a selects the decimal point glyph.
  expect(text).toMatch(/12[.:]50/);
  expect(text).toContain('km');
  expect(text).toMatch(/7[.:]9/);
  expect(await source(page).inputValue()).toBe(document);
});

test('siunitx visual quantities and their source survive editing, rebuilding and saving', async ({ page }, testInfo) => {
  const quantities = editor(page).locator('[data-texure-math-delimiter="text"]');
  const math = editor(page).locator('[data-texure-math-delimiter="$"]');
  const raw = editor(page).getByRole('textbox', { name: 'Custom LaTeX command' });
  await expect(quantities).toHaveCount(2);
  await expect(quantities.first().locator('.katex-html')).toHaveText('5m');
  await expect(quantities.last().locator('.katex-html')).toHaveText('42');
  await expect(math.locator('.katex-html')).toContainText('12.50');
  await expect(math.locator('msup')).toHaveText('s−1');
  await expect(raw).toHaveValue(String.raw`\num[round-mode=places,round-precision=1]{7.864}`);

  await selectText(page, 'Editable neighbor.');
  await page.getByRole('button', { name: 'Bold', exact: true }).click();
  const edited = String.raw`\SI {6}{\centi\metre}`;
  await quantities.first().click();
  await quantities.first().locator('input').fill(edited);
  await quantities.first().locator('input').press('Enter');
  await expect(quantities.first().locator('.katex-html')).toHaveText('6cm');
  await rebuildVisual(page);
  await expect(quantities.first().locator('.katex-html')).toHaveText('6cm');
  await expect(math.locator('msup')).toHaveText('s−1');
  const tex = await source(page).inputValue();
  for (const item of [edited, String.raw`\textbf{Editable neighbor.}`, await raw.inputValue(), String.raw`$v = \qty{12.50}{\kilo\metre\per\second}$`]) {
    expect(tex).toContain(item);
  }
  await page.screenshot({ path: testInfo.outputPath('siunitx-editor.png') });
  await page.getByRole('button', { name: 'File menu' }).click();
  const download = page.waitForEvent('download');
  await page.getByRole('menuitem', { name: /^Save\b/ }).click();
  const saved = testInfo.outputPath('edited.tex');
  await (await download).saveAs(saved);
  expect(await readFile(saved, 'utf8')).toBe(tex);
});
