import { test, expect } from '@playwright/test';
import { readFile } from 'node:fs/promises';
import { blockExternalRequests } from '../../support/documentJourney.js';

const before = String.raw`\documentclass{article}
\begin{document}
Version before
\end{document}`;
const after = String.raw`\documentclass{article}
\begin{document}
Version after
\end{document}`;
const src = (page) => page.getByRole('textbox', { name: 'LaTeX source' });
async function menu(page, name) {
  await page.getByRole('button', { name: 'File menu' }).click();
  await page.getByRole('menuitem', { name: new RegExp(`^${name}`) }).click();
}
test.beforeEach(async ({ page, context, baseURL }) => { await blockExternalRequests(page, context, baseURL); });

test('history restore updates the visual editor and survives another edit', async ({ page, baseURL }) => {
  await page.goto(baseURL);
  await src(page).fill(before);
  await page.getByRole('button', { name: 'Version history', exact: true }).click();
  const history = page.getByRole('dialog', { name: 'Version history' });
  await history.getByRole('button', { name: 'Save version' }).click();
  await expect(history.getByRole('button', { name: 'Restore version' })).toHaveCount(1);
  await page.keyboard.press('Escape');
  await src(page).fill(after);
  await page.getByRole('button', { name: 'Visual', exact: true }).click();
  const visual = page.locator('.latex-render-visual-editor[contenteditable=true]');
  await expect(visual).toContainText('Version after');
  await page.getByRole('button', { name: 'Version history', exact: true }).click();
  await history.getByRole('button', { name: /^Saved version/ }).first().click();
  await history.getByRole('button', { name: 'Restore version' }).click();
  await expect(visual).toContainText('Version before');
  await expect(visual).not.toContainText('Version after');
  await visual.click();
  await page.keyboard.press('End');
  await page.keyboard.type(' extra');
  await page.getByRole('button', { name: 'Source', exact: true }).click();
  await expect(src(page)).toHaveValue(/Version before/);
  await expect(src(page)).toHaveValue(/extra/);
});

test('invalid names cannot replace a valid name, and empty save gets the right filename', async ({ page, baseURL }) => {
  await page.goto(baseURL);
  const rename = page.getByRole('button', { name: 'Rename document' });
  await rename.click();
  const input = page.getByLabel('Document name');
  await input.fill('../NUL');
  await input.press('Enter');
  await expect(input).toHaveAttribute('aria-invalid', 'true');
  await input.fill('Résumé 2026.tex');
  await input.press('Enter');
  await expect(rename).toContainText('Résumé 2026');
  await src(page).fill('');
  const download = page.waitForEvent('download');
  await menu(page, 'Save');
  const saved = await download;
  expect(saved.suggestedFilename()).toBe('Résumé 2026.tex');
  expect(await readFile(await saved.path(), 'utf8')).toBe('');
  await expect(page.getByText('Autosaved on this browser')).toBeVisible();
  await page.reload();
  await page.getByRole('dialog', { name: 'Recover document' }).getByRole('button', { name: 'Restore draft' }).click();
  await expect(src(page)).toHaveValue('');
});

test('corrupt future storage is not overwritten and the editor remains usable', async ({ page, baseURL }) => {
  await page.goto(baseURL);
  await page.evaluate(async () => {
    await new Promise((resolve, reject) => {
      const request = indexedDB.open('texure-documents', 1);
      request.onerror = () => reject(request.error);
      request.onsuccess = () => {
        const tx = request.result.transaction('workspaces', 'readwrite');
        tx.objectStore('workspaces').put({ schema: 987, important: 'do not replace' }, '/');
        tx.oncomplete = () => { request.result.close(); resolve(); };
        tx.onabort = () => reject(tx.error);
      };
    });
  });
  await page.reload();
  await expect(page.getByRole('alert')).toContainText('Browser storage is unavailable');
  await src(page).fill(after);
  const download = page.waitForEvent('download');
  await menu(page, 'Save');
  expect(await readFile(await (await download).path(), 'utf8')).toBe(after);
  const preserved = await page.evaluate(async () => new Promise((resolve, reject) => {
    const request = indexedDB.open('texure-documents', 1);
    request.onerror = () => reject(request.error);
    request.onsuccess = () => {
      const tx = request.result.transaction('workspaces', 'readonly');
      const get = tx.objectStore('workspaces').get('/');
      get.onsuccess = () => resolve(get.result);
      get.onerror = () => reject(get.error);
    };
  }));
  expect(preserved).toEqual({ schema: 987, important: 'do not replace' });
});


test('slow startup recovery does not discard an edit made before storage loads', async ({ page, baseURL }) => {
  await page.goto(baseURL);
  await src(page).fill(before);
  await expect(page.getByText('Autosaved on this browser')).toBeVisible();
  await page.addInitScript(() => {
    const actualOpen = indexedDB.open.bind(indexedDB);
    indexedDB.open = (name, version) => {
      const real = actualOpen(name, version);
      if (name !== 'texure-documents') return real;
      return new Proxy(real, {
        set(target, prop, value) {
          if (prop === 'onsuccess') {
            target.onsuccess = (event) => setTimeout(() => value.call(target, event), 1000);
            return true;
          }
          return Reflect.set(target, prop, value, target);
        },
        get(target, prop) { const v = Reflect.get(target, prop, target); return typeof v === 'function' ? v.bind(target) : v; },
      });
    };
  });
  await page.reload({ waitUntil: 'domcontentloaded' });
  await src(page).fill(after);
  const recovery = page.getByRole('dialog', { name: 'Recover document' });
  await expect(recovery).toBeVisible();
  await recovery.getByRole('button', { name: 'Keep current document' }).click();
  await expect(page.getByText('Autosaved on this browser')).toBeVisible();
  await page.reload();
  await page.getByRole('dialog', { name: 'Recover document' }).getByRole('button', { name: 'Restore draft' }).click();
  await expect(src(page)).toHaveValue(after);
});


test('immediate unload warns while the latest edits have not been saved', async ({ page, baseURL }) => {
  await page.goto(baseURL);
  await expect(page.getByText('Autosave on this browser')).toBeVisible();
  await src(page).fill(after);
  const warned = await page.evaluate(() => {
    const event = new Event('beforeunload', { cancelable: true });
    window.dispatchEvent(event);
    return event.defaultPrevented;
  });
  expect(warned).toBe(true);
  await expect(page.getByText('Autosaved on this browser')).toBeVisible();
  const safe = await page.evaluate(() => {
    const event = new Event('beforeunload', { cancelable: true });
    window.dispatchEvent(event);
    return event.defaultPrevented;
  });
  expect(safe).toBe(false);
});

test('restoring the current version refreshes a stale draft before recovery', async ({ page, baseURL }) => {
  await page.addInitScript(() => {
    const originalSetInterval = window.setInterval.bind(window);
    window.allowTestAutosave = true;
    window.setInterval = (callback, delay, ...args) => delay === 750 && typeof callback === 'function'
      ? originalSetInterval(() => { if (window.allowTestAutosave) callback(...args); }, delay)
      : originalSetInterval(callback, delay, ...args);
  });
  await page.goto(baseURL);
  await src(page).fill(before);
  await page.getByRole('button', { name: 'Version history', exact: true }).click();
  const history = page.getByRole('dialog', { name: 'Version history' });
  await history.getByRole('button', { name: 'Save version' }).click();
  await expect(history.getByRole('button', { name: 'Restore version' })).toHaveCount(1);
  await page.keyboard.press('Escape');

  await src(page).fill(after);
  await expect(page.getByText('Autosaved on this browser')).toBeVisible();
  const storedDraft = () => page.evaluate(async () => new Promise((resolve, reject) => {
    const request = indexedDB.open('texure-documents', 1);
    request.onerror = () => reject(request.error);
    request.onsuccess = () => {
      const db = request.result;
      const tx = db.transaction('workspaces', 'readonly');
      const get = tx.objectStore('workspaces').get('/');
      get.onsuccess = () => resolve(get.result?.draft?.doc?.source);
      get.onerror = () => reject(get.error);
      tx.oncomplete = () => db.close();
    };
  }));
  await expect.poll(storedDraft).toBe(after);
  await page.evaluate(() => { window.allowTestAutosave = false; });
  await src(page).fill(before);
  await page.getByRole('button', { name: 'Version history', exact: true }).click();
  expect(await storedDraft()).toBe(after);
  await history.getByRole('button', { name: /^Saved version/ }).first().click();
  await history.getByRole('button', { name: 'Restore version' }).click();
  await expect(history).toHaveCount(0);
  await expect(src(page)).toHaveValue(before);
  await expect.poll(storedDraft).toBe(before);

  await page.reload();
  const recovery = page.getByRole('dialog', { name: 'Recover document' });
  await recovery.getByRole('button', { name: 'Restore draft' }).click();
  await expect(src(page)).toHaveValue(before);
});
