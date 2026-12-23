import { test, expect } from '@playwright/test';
import { readFile } from 'node:fs/promises';
import { blockExternalRequests } from '../../support/documentJourney.js';
import { caretAfter, editor, rebuildVisual, selectText, source } from '../../support/wysiwygInsert.js';
import { inspectPdf } from '../../support/pdf.js';

const decision = String.raw`\begin{decision}
Proof  % retain  these spaces


Result \textbf{\risk{Quartz}}
\end{decision}`;
const document = String.raw`\documentclass{article}
\newcommand{\risk}[1]{#1}
\newenvironment{decision}{\begin{quote}}{\end{quote}}
\begin{document}
First paragraph.

${decision}

Last paragraph with \risk{Amber}.
\end{document}`;

test.beforeEach(async ({ page, context, baseURL }) => {
  await blockExternalRequests(page, context, baseURL);
  await page.goto(new URL('?mode=document', baseURL).href);
  await source(page).fill(document);
});

test('custom LaTeX remains exact through a neighboring edit, raw edit, rebuild, save and PDF export', async ({ page }, testInfo) => {
  test.setTimeout(120_000);
  const block = editor(page).getByRole('textbox', { name: 'Custom LaTeX environment' });
  const command = editor(page).getByRole('textbox', { name: 'Custom LaTeX command' });
  await expect(block).toHaveValue(decision);
  await expect(command).toHaveValue('\\risk{Amber}');
  await selectText(page, 'First paragraph.');
  await page.getByRole('button', { name: 'Bold', exact: true }).click();
  let tex = await source(page).inputValue();
  expect(tex).toContain('\\textbf{First paragraph.}');
  expect(tex).toContain(decision);
  await command.fill('\\risk{Cobalt}');
  await rebuildVisual(page);
  await expect(block).toHaveValue(decision);
  await expect(command).toHaveValue('\\risk{Cobalt}');
  const replace = decision.replace('Quartz', 'Zinc');
  await block.fill(replace);
  await caretAfter(page, 'Last paragraph');
  await page.keyboard.type(' edited');
  await rebuildVisual(page);
  await expect(block).toHaveValue(replace);
  tex = await source(page).inputValue();
  expect(tex).toContain(replace);
  expect(tex).toContain('Last paragraph edited with \\risk{Cobalt}.');
  const menu = page.getByRole('button', { name: 'File menu' });
  await menu.click();
  const save = page.waitForEvent('download');
  await page.getByRole('menuitem', { name: /^Save\b/ }).click();
  expect(await readFile(await (await save).path(), 'utf8')).toBe(tex);
  await menu.click();
  const pdf = page.waitForEvent('download');
  await page.getByRole('menuitem', { name: /^Export PDF/ }).click();
  const output = testInfo.outputPath('custom-source.pdf');
  await (await pdf).saveAs(output);
  const { hasPage, text } = inspectPdf(await readFile(output));
  expect(hasPage).toBe(true);
  expect(text).toContain('Zinc');
  expect(text).toContain('Cobalt');
});

test('pasting into custom source edits the focused fragment and keeps rich prose outside', async ({ page }) => {
  const command = editor(page).getByRole('textbox', { name: 'Custom LaTeX command' });
  await command.evaluate((el) => { el.focus(); el.select(); });
  // The visual editor must leave the browser's ordinary text-field paste action intact.
  const nativePaste = await command.evaluate((el) => {
    const data = new DataTransfer();
    data.setData('text/plain', '\\risk{A \\& B}');
    data.setData('text/html', '<strong>clipboard markup</strong>');
    return el.dispatchEvent(new ClipboardEvent('paste', { clipboardData: data, bubbles: true, cancelable: true }));
  });
  expect(nativePaste).toBe(true);
  // Untrusted synthetic events have no browser paste action; deliver the clipboard text to the focused target.
  await page.keyboard.insertText('\\risk{A \\& B}');
  await expect(command).toHaveValue('\\risk{A \\& B}');
  expect(await source(page).inputValue()).toContain('Last paragraph with \\risk{A \\& B}.');
  await command.press('ControlOrMeta+z');
  await expect(command).toHaveValue('\\risk{Amber}');
  expect(await source(page).inputValue()).toContain('Last paragraph with \\risk{Amber}.');
});
