import { test, expect } from '@playwright/test';
import { readFile } from 'node:fs/promises';
import { blockExternalRequests } from '../../support/documentJourney';
import { inspectPdf, pdfLines } from '../../support/pdf';

const source = page => page.getByRole('textbox', { name: 'LaTeX source' });
const visual = page => page.getByRole('textbox', { name: 'Visual editor' });
const file = (page, path) => page.getByRole('navigation', { name: 'Project files' }).getByRole('button', { name: path, exact: true });
const saved = page => expect(page.getByRole('status').filter({ hasText: 'Saved on this browser' })).toBeVisible();
const text = (name, content) => ({ name, mimeType: 'text/plain', buffer: Buffer.from(content) });
const main = '\\documentclass{article}\n\\begin{document}\nRootMarker\n\\input{chapters/one}\n\\end{document}\n';

const picture = page => page.evaluate(() => {
  const canvas = document.createElement('canvas');
  canvas.width = 40; canvas.height = 20;
  canvas.getContext('2d').fillRect(0, 0, 40, 20);
  return canvas.toDataURL('image/png').split(',')[1];
});

async function fileMenu(page, name) {
  await page.getByRole('button', { name: 'File menu' }).click();
  await page.getByRole('menuitem', { name }).click();
}

async function addFile(page, path, content) {
  await page.getByRole('button', { name: 'New file', exact: true }).click();
  await page.getByLabel('New file name').fill(path);
  await page.keyboard.press('Enter');
  await expect(file(page, path)).toHaveAttribute('aria-current', 'page');
  await source(page).fill(content);
}

async function insertPicture(page, name) {
  const buffer = Buffer.from(await picture(page), 'base64');
  await page.getByRole('tab', { name: 'Insert' }).or(page.getByRole('button', { name: 'Insert', exact: true })).first().click();
  await page.getByRole('button', { name: /^(Insert )?Image/ }).first().click();
  const chooser = page.waitForEvent('filechooser');
  await page.getByRole('button', { name: 'Choose image file(s)' }).click();
  await (await chooser).setFiles({ name, mimeType: 'image/png', buffer });
}

test.beforeEach(async ({ page, context, baseURL }) => {
  await blockExternalRequests(page, context, baseURL, new URL(baseURL).pathname);
});

test('the landing page picks files in the sidebar for the source and visual editors and keeps chapters includable', async ({ page, baseURL }, info) => {
  test.setTimeout(180_000);
  await page.goto(baseURL);
  await expect(file(page, 'main.tex')).toHaveAttribute('aria-current', 'page');
  await expect(visual(page)).toContainText('Rich Text and Math Demo');
  await source(page).fill(main);
  await addFile(page, 'chapters/one.tex', '\\section{First}\n\nChapterMarker.\n');
  await expect(visual(page)).toContainText('ChapterMarker.');
  await expect(visual(page)).not.toContainText('RootMarker');

  await visual(page).getByText('ChapterMarker.').click();
  await page.keyboard.press('End');
  await page.keyboard.type(' VisualMarker.');
  await expect(source(page)).toHaveValue('\\section{First}\n\nChapterMarker. VisualMarker.\n');
  await insertPicture(page, 'my plot.png');
  await expect(source(page)).toHaveValue(/\\includegraphics\[width=\\linewidth\]\{images\/my-plot\.png\}/);
  await expect(source(page)).not.toHaveValue(/documentclass/);
  await expect(file(page, 'images/my-plot.png')).toBeVisible();
  await expect(file(page, 'chapters/one.tex')).toHaveAttribute('aria-current', 'page');

  await saved(page);
  await page.reload();
  await expect(source(page)).toHaveValue(/VisualMarker/);
  const image = visual(page).locator('img');
  await expect.poll(() => image.evaluate(img => img.naturalWidth)).toBe(40);
  await page.screenshot({ path: info.outputPath('chapter.png') });
  await file(page, 'main.tex').click();
  await expect(source(page)).toHaveValue(main.replace('\\begin{document}', '\\usepackage{graphicx}\n\\begin{document}'));
  await expect(visual(page)).toContainText('RootMarker');

  await page.getByRole('button', { name: 'Preview PDF' }).click();
  const link = page.getByRole('link', { name: 'Download PDF' });
  await expect(link).toBeVisible({ timeout: 140_000 });
  await expect(visual(page)).toHaveCount(0);
  await expect(source(page)).toBeVisible();
  await page.screenshot({ path: info.outputPath('with-pdf.png') });
  const download = page.waitForEvent('download');
  await link.click();
  const bytes = await readFile(await (await download).path());
  const words = pdfLines(bytes).map(line => line.text).join(' ');
  for (const marker of ['RootMarker', 'ChapterMarker', 'VisualMarker']) expect(words).toContain(marker);
  expect(inspectPdf(bytes).text).toMatch(/\/Subtype\s*\/Image\b/);
  await page.getByRole('button', { name: 'Close preview' }).click();
  await expect(visual(page)).toBeVisible();
});

test('an autosaved document and its image open as the first project and stay available on their own', async ({ page, baseURL }) => {
  await page.goto(new URL('?mode=document', baseURL).href);
  await source(page).fill('\\documentclass{article}\n\\begin{document}\nDraftMarker\n\\end{document}\n');
  await page.getByRole('button', { name: 'Rename document' }).click();
  await page.getByRole('textbox', { name: 'Document name' }).fill('My Paper');
  await page.getByRole('textbox', { name: 'Document name' }).press('Enter');
  await visual(page).getByText('DraftMarker').click();
  await insertPicture(page, 'figure.png');
  await expect(source(page)).toHaveValue(/texure-image:/);
  const single = await source(page).inputValue();
  await expect(page.getByText('Autosaved on this browser')).toBeVisible();

  await page.goto(baseURL);
  await expect(page.getByRole('heading', { name: 'My Paper' })).toBeVisible();
  await expect(source(page)).toHaveValue(/\{assets\/image-1\.png\}/);
  await expect(file(page, 'assets/image-1.png')).toBeVisible();
  await addFile(page, 'notes.txt', 'Only this file changed');
  await saved(page);
  await page.reload();
  await file(page, 'main.tex').click();
  await expect(source(page)).toHaveValue(/DraftMarker/);
  await expect.poll(() => visual(page).locator('img').evaluate(img => img.naturalWidth)).toBe(40);
  await fileMenu(page, /^Single document/);
  await expect(source(page)).toHaveValue(single);
});

test('importing TeX files replaces the untouched sample, and edits are never replaced silently', async ({ page, baseURL }) => {
  await page.goto(baseURL);
  const upload = page.getByLabel('Import project files');
  await upload.setInputFiles([text('main.tex', main), text('refs.bib', '@misc{a}')]);
  await expect(source(page)).toHaveValue(main);
  const answer = async accept => {
    const [dialog] = await Promise.all([page.waitForEvent('dialog').then(async asked => {
      await (accept ? asked.accept() : asked.dismiss());
      return asked;
    }), upload.setInputFiles([text('main.tex', 'Overwrite')])]);
    expect(dialog.message()).toBe('The project already has main.tex. Replace it?');
  };
  await answer(false);
  await expect(source(page)).toHaveValue(main);
  await answer(true);
  await expect(source(page)).toHaveValue('Overwrite');
  await source(page).press('ControlOrMeta+z');
  await expect(source(page)).toHaveValue(main);
  await file(page, 'refs.bib').click();
  await expect(visual(page)).toHaveCount(0);
  await expect(source(page)).toHaveValue('@misc{a}');
});

test('the chosen view follows the file selection, search opens the source, and the sidebar can be hidden', async ({ page, baseURL }) => {
  await page.goto(baseURL);
  await addFile(page, 'two.tex', 'Needle here');
  const view = name => page.getByRole('group', { name: 'Editor view' }).getByRole('button', { name });
  await view('Visual').click();
  await file(page, 'main.tex').click();
  await expect(view('Visual')).toHaveAttribute('aria-pressed', 'true');
  await expect(source(page)).toHaveCount(0);
  await page.getByRole('searchbox', { name: 'Search project' }).fill('needle');
  await page.getByRole('button', { name: /two\.tex:1/ }).click();
  expect(await source(page).evaluate(el => el.value.slice(el.selectionStart, el.selectionEnd))).toBe('Needle');

  const panel = page.getByRole('button', { name: 'Project files panel' });
  await expect(panel).toHaveAttribute('aria-expanded', 'true');
  const before = (await source(page).boundingBox()).width;
  await panel.click();
  await expect(page.getByRole('complementary', { name: 'Project sidebar' })).toHaveCount(0);
  expect((await source(page).boundingBox()).width).toBeGreaterThan(before + 200);
});
