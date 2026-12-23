import { test, expect } from '@playwright/test';
import { blockExternalRequests } from '../../support/documentJourney.js';
import { doc, editor, source, openInsertTab, insertButton, selectText, caretAfter, rebuildVisual } from '../../support/wysiwygInsert.js';

const marker = (page, number) => editor(page).getByRole('button', { name: 'Edit footnote ' + number, exact: true });
const dialog = (page) => page.getByRole('dialog');
test.beforeEach(async ({ page, context, baseURL }) => {
  await blockExternalRequests(page, context, baseURL);
  await page.goto(new URL('?mode=document', baseURL).href);
});

test('visual footnotes preserve a selected phrase, cancel cleanly, and edit by keyboard', async ({ page }) => {
  const before = doc('A phrase ends here.');
  await source(page).fill(before);
  await openInsertTab(page);
  await selectText(page, 'phrase');
  await insertButton(page, 'footnote').click();
  await expect(dialog(page).getByLabel('Footnote text')).toBeFocused();
  await dialog(page).getByLabel('Footnote text').fill('First draft');
  await page.keyboard.press('Escape');
  await expect(source(page)).toHaveValue(before);
  await selectText(page, 'phrase');
  await insertButton(page, 'footnote').click();
  await dialog(page).getByLabel('Footnote text').fill('R&D at 12% {total}');
  await dialog(page).getByRole('button', { name: 'Insert footnote' }).click();
  await expect(source(page)).toHaveValue(/A phrase\\footnote\{R\\&D at 12\\% \\\{total\\\}\} ends here\./);
  await expect(marker(page, 1)).toHaveValue('1');
  await rebuildVisual(page);
  await marker(page, 1).focus();
  await page.keyboard.press('Enter');
  await expect(dialog(page).getByLabel('Footnote text')).toHaveValue('R&D at 12% {total}');
  await dialog(page).getByLabel('Footnote text').fill('Updated');
  await dialog(page).getByRole('button', { name: 'Save footnote' }).click();
  await expect(source(page)).toHaveValue(/A phrase\\footnote\{Updated\} ends here\./);
  await caretAfter(page, 'ends here.');
  await page.keyboard.press('ControlOrMeta+z');
  await expect(source(page)).toHaveValue(/R\\&D at 12\\%/);
  await page.keyboard.press('ControlOrMeta+Shift+z');
  await expect(source(page)).toHaveValue(/\\footnote\{Updated\}/);
});

test('moving a paragraph by cut and paste renumbers attached footnotes in their new order', async ({ page, context }) => {
  await context.grantPermissions(['clipboard-read', 'clipboard-write']);
  await source(page).fill(doc('Alpha\\footnote{A}.\n\nBeta\\footnote{B}.'));
  await editor(page).evaluate((root) => {
    root.focus();
    const selection = window.getSelection();
    const range = document.createRange();
    range.selectNodeContents(root.firstElementChild);
    selection.removeAllRanges();
    selection.addRange(range);
  });
  await page.keyboard.press('ControlOrMeta+x');
  await expect(marker(page, 1)).toHaveAttribute('data-texure-latex', '\\footnote{B}');
  await caretAfter(page, '.');
  await page.keyboard.press('Enter');
  await page.keyboard.press('ControlOrMeta+v');
  await expect(source(page)).toHaveValue(/Beta\\footnote\{B\}\.\s+Alpha\\footnote\{A\}\./);
  await rebuildVisual(page);
  await expect(marker(page, 1)).toHaveAttribute('data-texure-latex', '\\footnote{B}');
  await expect(marker(page, 2)).toHaveAttribute('data-texure-latex', '\\footnote{A}');
});

test('footnotes from source keep nested markup, explicit numbering and guard incomplete raw edits', async ({ page }) => {
  await source(page).fill(doc('One\\footnote[7]{See \\emph{terms}} and two\\footnote{text}.'));
  await marker(page, 7).click();
  await dialog(page).getByLabel('Footnote LaTeX').fill('See \\textbf{unclosed');
  await expect(dialog(page).getByRole('button', { name: 'Save footnote' })).toBeDisabled();
  await dialog(page).getByLabel('Footnote LaTeX').fill('See \\textbf{details}');
  await dialog(page).getByRole('button', { name: 'Save footnote' }).click();
  await expect(source(page)).toHaveValue(/One\\footnote\[7\]\{See \\textbf\{details\}\} and two\\footnote\{text\}\./);
  await expect(marker(page, 1)).toHaveValue('1');
  await caretAfter(page, 'One');
  await openInsertTab(page);
  await insertButton(page, 'footnote').click();
  await dialog(page).getByLabel('Footnote text').fill('Added at caret');
  await dialog(page).getByRole('button', { name: 'Insert footnote' }).click();
  await expect(source(page)).toHaveValue(/One\\footnote\{Added at caret\}\\footnote\[7\]/);
  await expect(marker(page, 2)).toHaveAttribute('data-texure-latex', '\\footnote{text}');
});
