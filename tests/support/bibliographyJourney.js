import { expect } from '@playwright/test';
import { readFile, writeFile } from 'node:fs/promises';
import { blockExternalRequests } from './documentJourney';
import { inspectPdf, pdfLines } from './pdf';

const mime = 'text/plain';
const entry = '% preserved\r\n@string{inst = "Institute"}\r\n@book(ledger,\r\n author={Mira Vale}, title={Copper Ledger}, publisher = inst, year=2025, custom={keep {all}}\r\n)\r\n';
const chapter = 'First TARGET second.\n% \\cite{ledger}\n';
const document = '\\documentclass{article}\n\\begin{document}\n\\input{chapter}\nDocument citation \\cite{ledger}.\n\\end{document}\n';
const button = (page, name) => page.getByRole('button', { name, exact: true });
async function openBibliography(page) {
  await button(page, 'File menu').click();
  await page.getByRole('menuitem', { name: /^Bibliography/ }).click();
}
const file = (name, content) => ({ name, mimeType: mime, buffer: Buffer.from(content) });

export function bibliographyJourneys(test) {
  test('bibliography resolves citations in both directions and rebuilds a native PDF after a database-only edit', async ({ page, context, baseURL }, info) => {
    test.setTimeout(240000);
    const blocked = await blockExternalRequests(page, context, baseURL, new URL(baseURL).pathname);
    await page.goto('?mode=project');
    const source = page.getByRole('textbox', { name: 'LaTeX source' });
    await page.getByLabel('Import project files').setInputFiles([file('main.tex', document), file('chapter.tex', chapter)]);
    await button(page, 'chapter.tex').click();
    await expect(source).toHaveValue(chapter);
    await source.evaluate(el => { el.focus(); el.setSelectionRange(6, 12); });
    const open = () => openBibliography(page);
    const dialog = page.getByRole('dialog', { name: 'Bibliography' });
    await open();
    await expect(button(dialog, 'Add missing entry ledger')).toBeVisible();
    await dialog.getByLabel('Import bibliography file').setInputFiles(file('ledger.bib', entry));
    await expect(dialog.getByRole('status')).toHaveText('Bibliography imported.');
    await button(dialog, 'Insert citation ledger').click();
    await expect(source).toHaveValue(chapter.replace('TARGET', '\\cite{ledger}'));
    await expect(source).toBeFocused();
    expect(await source.evaluate(el => el.selectionStart)).toBe('First \\cite{ledger}'.length);
    await page.keyboard.press('ControlOrMeta+z');
    await expect(source).toHaveValue(chapter);
    await page.keyboard.press('ControlOrMeta+Shift+z');
    await expect(source).toHaveValue(chapter.replace('TARGET', '\\cite{ledger}'));

    await open();
    await expect(dialog.getByText(/references.bib · 2 citations/)).toBeVisible();
    await button(dialog, 'Edit ledger').click();
    await dialog.getByLabel('Citation key').fill('vale25');
    await button(dialog, 'Save entry').click();
    await expect(button(dialog, 'Edit vale25')).toBeVisible();
    await button(dialog, 'Close').click();
    await expect(source).toHaveValue(chapter.replace('TARGET', '\\cite{vale25}'));
    await button(page, 'main.tex').click();
    await expect(source).toHaveValue(document.replace('cite{ledger}', 'cite{vale25}').replace('\\end{document}', '\n\\bibliographystyle{plain}\n\\bibliography{references}\n\\end{document}'));
    const texBefore = await source.inputValue();

    async function compileAndRead(label, expected) {
      await button(page, 'Preview PDF').click();
      const link = page.getByRole('link', { name: 'Download PDF' });
      await expect(link).toBeVisible({ timeout: 120000 });
      const download = page.waitForEvent('download');
      await link.click();
      const pdf = await download;
      const bytes = await readFile(await pdf.path());
      const lines = pdfLines(bytes).map(line => line.text).join(' ');
      expect(inspectPdf(bytes)).toMatchObject({ header: '%PDF-', hasPage: true, hasEof: true });
      expect(lines.replace(/\s/g, '')).toContain(expected.replace(/\s/g, ''));
      expect(lines).toContain('[1]');
      expect(lines).not.toContain('[?]');
      await writeFile(info.outputPath(label + '.pdf'), bytes);
      await writeFile(info.outputPath(label + '-text.txt'), lines);
      return lines;
    }
    await compileAndRead('original', 'Copper Ledger');
    await open();
    await button(dialog, 'Edit vale25').click();
    await dialog.getByLabel('Title', { exact: true }).fill('Emerald Ledger');
    await button(dialog, 'Save entry').click();
    await expect(dialog.getByRole('status')).toHaveText('Entry saved.');
    await button(dialog, 'Close').click();
    await expect(page.getByRole('link', { name: 'Download PDF' })).toHaveCount(0);
    await expect(source).toHaveValue(texBefore);
    expect(await compileAndRead('revised', 'Emerald Ledger')).not.toContain('CopperLedger');
    await open();
    const download = page.waitForEvent('download');
    await button(dialog, 'Export .bib').click();
    const bytes = await readFile(await (await download).path());
    expect(bytes.toString()).toBe(entry.replace('book(ledger', 'book(vale25').replace('Copper Ledger', 'Emerald Ledger'));
    await writeFile(info.outputPath('exported.bib'), bytes);
    await button(dialog, 'Close').click();
    await page.reload();
    await open();
    await expect(dialog.getByText('Emerald Ledger', { exact: false })).toBeVisible();
    await writeFile(info.outputPath('blocked-requests.json'), JSON.stringify(blocked));
    expect(blocked.filter(url => !url.startsWith('https://fonts.googleapis.com/'))).toEqual([]);
  });

  test('bibliography import and key conflicts retain existing entries, missing citations can be resolved and deleted', async ({ page, baseURL, context }, info) => {
    const blocked = await blockExternalRequests(page, context, baseURL, new URL(baseURL).pathname);
    await page.goto('?mode=project');
    const source = page.getByRole('textbox', { name: 'LaTeX source' });
    await page.getByLabel('Import project files').setInputFiles([file('main.tex', document), file('refs.bib', entry)]);
    await button(page, 'main.tex').click();
    await source.fill(document.replace('\\input{chapter}', '\\cite{absent}'));
    const open = () => openBibliography(page);
    const dialog = page.getByRole('dialog', { name: 'Bibliography' });
    await open();
    for (const [text, pattern] of [['@misc{partial}\n@book{a,title={oops}', /Unclosed|Expected/], ['@misc{partial}\n@book{ledger}', /already exists/]]) {
      await dialog.getByLabel('Import bibliography file').setInputFiles(file('import.bib', text));
      await expect(dialog.getByRole('alert')).toContainText(pattern);
      await expect(button(dialog, 'Edit partial')).toHaveCount(0);
      const download = page.waitForEvent('download');
      await button(dialog, 'Export .bib').click();
      expect(await readFile(await (await download).path(), 'utf8')).toBe(entry);
    }
    await button(dialog, 'Add missing entry absent').click();
    await dialog.getByLabel('Title', { exact: true }).fill('Found');
    await button(dialog, 'Save entry').click();
    await expect(button(dialog, 'Add missing entry absent')).toHaveCount(0);
    await button(dialog, 'Edit absent').click();
    await dialog.getByLabel('Citation key').fill('ledger');
    await button(dialog, 'Save entry').click();
    await expect(dialog.getByRole('alert')).toContainText('already exists');
    await button(dialog, 'Cancel').click();
    await button(dialog, 'Delete absent').click();
    await expect(dialog.getByText(/citations will be listed as missing/)).toBeVisible();
    await button(dialog, 'Confirm deletion').click();
    await expect(button(dialog, 'Add missing entry absent')).toBeVisible();
    await info.attach('missing-citation.png', { body: await page.screenshot(), contentType: 'image/png' });
    await writeFile(info.outputPath('blocked-requests.json'), JSON.stringify(blocked));
    expect(blocked.filter(url => !url.startsWith('https://fonts.googleapis.com/'))).toEqual([]);
  });
  test('bibliography protects a newer tab’s raw database edits during a stale form save', async ({ page, context, baseURL }) => {
    await blockExternalRequests(page, context, baseURL, new URL(baseURL).pathname);
    await page.goto('?mode=project');
    await page.getByLabel('Import project files').setInputFiles([file('main.tex', document), file('refs.bib', entry)]);
    await expect(button(page, 'refs.bib')).toBeVisible();
    await expect(page.getByRole('status', { name: '' }).filter({ hasText: 'Saved on this browser' })).toBeVisible();
    const stale = await context.newPage();
    await stale.goto(new URL('?mode=project', baseURL).href);
    await openBibliography(stale);
    const staleDialog = stale.getByRole('dialog', { name: 'Bibliography' });
    await button(staleDialog, 'Edit ledger').click();
    await staleDialog.getByLabel('Title', { exact: true }).fill('Stale copy');

    await button(page, 'refs.bib').click();
    const source = page.getByRole('textbox', { name: 'LaTeX source' });
    const newer = entry.replace('Copper Ledger', 'Newest Ledger').replaceAll('\r\n', '\n');
    await source.fill(newer);
    await expect(page.getByRole('status').filter({ hasText: 'Saved on this browser' })).toBeVisible();
    await button(staleDialog, 'Save entry').click();
    await expect(staleDialog.getByRole('alert')).toContainText('Another tab');
    await expect(staleDialog.getByLabel('Title', { exact: true })).toHaveValue('Stale copy');
    await page.reload();
    await expect(source).toHaveValue(newer);
    await openBibliography(page);
    const fresh = page.getByRole('dialog', { name: 'Bibliography' });
    await button(fresh, 'Edit ledger').click();
    await expect(fresh.getByLabel('Title', { exact: true })).toHaveValue('Newest Ledger');
  });
}
