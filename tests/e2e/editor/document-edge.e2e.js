import { test, expect } from '@playwright/test';
import { readFile } from 'node:fs/promises';
import { blockExternalRequests, readStoredWorkspace } from '../../support/documentJourney.js';

const original = String.raw`\documentclass{article}
\begin{document}
Original saved source
\end{document}`;
const changed = String.raw`\documentclass{article}
\begin{document}
Current unsaved source
\end{document}`;
const source = (page) => page.getByRole('textbox', { name: 'LaTeX source' });
async function menu(page, name) {
  await page.getByRole('button', { name: 'File menu' }).click();
  await page.getByRole('menuitem', { name: new RegExp(`^${name}`) }).click();
}

test.beforeEach(async ({ page, context, baseURL }) => {
  await blockExternalRequests(page, context, baseURL);
});

test('opening a file with autosave off preserves the replaced document in history', async ({ page, baseURL }) => {
  await page.addInitScript(() => { delete window.showOpenFilePicker; });
  await page.goto(new URL('?mode=document', baseURL).href);
  await expect(page.getByText('Autosave on this browser')).toBeVisible();
  await source(page).fill(changed);
  await menu(page, 'Settings');
  const settings = page.getByRole('dialog', { name: 'Settings' });
  const autosave = settings.getByRole('checkbox', { name: 'Autosave' });
  await expect(autosave).toBeChecked();
  await autosave.click();
  await expect(autosave).not.toBeChecked();
  await settings.getByRole('button', { name: 'Done' }).click();
  await expect(page.getByText('Autosave off')).toBeVisible();
  const chooser = page.waitForEvent('filechooser');
  await menu(page, 'Open');
  await (await chooser).setFiles({ name: 'opened.tex', mimeType: 'text/plain', buffer: Buffer.from(original) });
  await expect(source(page)).toHaveValue(original);
  await page.getByRole('button', { name: 'Version history', exact: true }).click();
  const history = page.getByRole('dialog', { name: 'Version history' });
  await history.getByText('Preview source').first().click();
  await expect(history.locator('pre')).toContainText('Current unsaved source');
  await history.getByRole('button', { name: 'Restore version' }).first().click();
  await expect(source(page)).toHaveValue(changed);
});

test('reopening with autosave off uses the starter document and retains the saved version', async ({ page, baseURL }) => {
  await page.goto(new URL('?mode=document', baseURL).href);
  const starter = await source(page).inputValue();
  await source(page).fill(original);
  await expect(page.getByText('Autosaved on this browser')).toBeVisible();
  await menu(page, 'Settings');
  const settings = page.getByRole('dialog', { name: 'Settings' });
  const autosave = settings.getByRole('checkbox', { name: 'Autosave' });
  await expect(autosave).toBeChecked();
  await autosave.click();
  await expect(autosave).not.toBeChecked();
  await settings.getByRole('button', { name: 'Done' }).click();
  await expect(page.getByText('Autosave off')).toBeVisible();
  expect(await readStoredWorkspace(page, baseURL)).toMatchObject({
    enabled: false, draft: null, versions: [{ doc: { source: original } }],
  });
  await page.reload();
  await expect(source(page)).toHaveValue(starter);
  await expect(page.getByText('Autosave off')).toBeVisible();
  await expect(page.getByRole('dialog')).toHaveCount(0);
  await page.getByRole('button', { name: 'Version history', exact: true }).click();
  const history = page.getByRole('dialog', { name: 'Version history' });
  await history.getByText('Preview source', { exact: true }).click();
  await expect(history.locator('pre')).toHaveText(original);
  await history.getByRole('button', { name: 'Restore version', exact: true }).click();
  await expect(source(page)).toHaveValue(original);
});

test('a stale tab cannot overwrite a newer saved draft and can download its own copy', async ({ page, context, baseURL }) => {
  await page.goto(new URL('?mode=document', baseURL).href);
  await expect(page.getByText('Autosave on this browser')).toBeVisible();
  const other = await context.newPage();
  await other.goto(new URL('?mode=document', baseURL).href);
  await expect(other.getByText('Autosave on this browser')).toBeVisible();
  await source(page).fill(original);
  await expect(page.getByText('Autosaved on this browser')).toBeVisible();
  await source(other).fill(changed);
  await expect(other.getByRole('alert')).toContainText('Another tab saved a newer draft');
  const download = other.waitForEvent('download');
  await menu(other, 'Save');
  expect(await readFile(await (await download).path(), 'utf8')).toBe(changed);
  await other.close();
  await page.reload();
  await expect(source(page)).toHaveValue(original);
});

test('storage unavailability is visible and does not prevent downloading', async ({ page, baseURL }) => {
  await page.addInitScript(() => { Object.defineProperty(window, 'indexedDB', { value: undefined, configurable: true }); });
  await page.goto(new URL('?mode=document', baseURL).href);
  await expect(page.getByRole('alert')).toContainText('Browser storage is unavailable');
  await source(page).fill(changed);
  const download = page.waitForEvent('download');
  await menu(page, 'Save');
  expect(await readFile(await (await download).path(), 'utf8')).toBe(changed);
});


test('opening a slow native file serializes replacement and detaches the old handle on rename', async ({ page, baseURL }) => {
  await page.addInitScript(() => {
    window.showOpenFilePicker = async () => [{
      getFile: () => new Promise((resolve) => {
        window.finishOpening = () => resolve(new File(['First imported source'], 'imported.tex'));
      }),
      createWritable: async () => { throw new Error('Renaming must not write to the original file'); },
    }];
  });
  await page.goto(new URL('?mode=document', baseURL).href);
  await expect(page.getByText('Autosave on this browser')).toBeVisible();
  await source(page).fill(changed);
  await menu(page, 'Open');
  await expect(page.locator('textarea[aria-label="LaTeX source"]').locator('xpath=ancestor::*[@inert]')).toHaveCount(1);
  await expect(page.getByRole('button', { name: 'Rename document' })).toBeDisabled();
  await page.evaluate(() => window.finishOpening());
  await expect(source(page)).toHaveValue('First imported source');
  const rename = page.getByRole('button', { name: 'Rename document' });
  await expect(rename).toContainText('imported');
  await rename.click();
  const name = page.getByRole('textbox', { name: 'Document name' });
  await name.fill('New copy');
  await name.press('Enter');
  const download = page.waitForEvent('download');
  await menu(page, 'Save');
  const saved = await download;
  expect(saved.suggestedFilename()).toBe('New copy.tex');
  expect(await readFile(await saved.path(), 'utf8')).toBe('First imported source');
});


test('reopened tabs share the saved draft and protect newer edits from a stale tab', async ({ page, context, baseURL }) => {
  await page.goto(new URL('?mode=document', baseURL).href);
  await source(page).fill(original);
  await expect(page.getByText('Autosaved on this browser')).toBeVisible();
  await page.reload();
  await expect(source(page)).toHaveValue(original);
  const other = await context.newPage();
  await other.goto(new URL('?mode=document', baseURL).href);
  await expect(source(other)).toHaveValue(original);
  await source(other).fill(changed);
  await expect(other.getByText('Autosaved on this browser')).toBeVisible();
  const local = original.replace('Original saved source', 'Edit in the first tab');
  await source(page).fill(local);
  await expect(page.getByRole('alert')).toContainText('Another tab saved a newer draft');
  const download = page.waitForEvent('download');
  await menu(page, 'Save');
  expect(await readFile(await (await download).path(), 'utf8')).toBe(local);
  await page.reload();
  await expect(source(page)).toHaveValue(changed);
});
