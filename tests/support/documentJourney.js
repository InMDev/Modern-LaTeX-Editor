import { expect } from '@playwright/test';
import { readFile } from 'node:fs/promises';

const draftSource = String.raw`\documentclass{article}
\begin{document}
Draft one marker.
\end{document}
`;
const laterSource = String.raw`\documentclass{article}
\begin{document}
Later two marker.
\end{document}
`;

export async function blockExternalRequests(page, context, baseURL, basePath = '/') {
  const origin = new URL(baseURL).origin;
  const blocked = [];
  await context.route('**/*', (route) => {
    const url = new URL(route.request().url());
    if (url.origin === origin && url.pathname.startsWith(basePath) && !/\/api\//.test(url.pathname)) return route.continue();
    blocked.push(url.href);
    return route.abort('blockedbyclient');
  });
  await context.routeWebSocket(/.*/, async (socket) => {
    const url = new URL(socket.url());
    if (url.hostname === '127.0.0.1' && url.port === new URL(baseURL).port) return socket.connectToServer();
    blocked.push(socket.url());
    return socket.close();
  });
  return blocked;
}

export function readStoredWorkspace(page, baseURL) {
  return page.evaluate((key) => new Promise((resolve, reject) => {
    const open = indexedDB.open('texure-documents', 1);
    open.onerror = () => reject(open.error);
    open.onsuccess = () => {
      const db = open.result;
      const tx = db.transaction('workspaces', 'readonly');
      const get = tx.objectStore('workspaces').get(key);
      tx.oncomplete = () => { db.close(); resolve(get.result); };
      tx.onabort = () => { db.close(); reject(tx.error); };
    };
  }), new URL(baseURL).pathname);
}

export async function runDocumentJourney(page, baseURL) {
  const source = page.getByRole('textbox', { name: 'LaTeX source' });
  const rename = page.getByRole('button', { name: 'Rename document' });
  const fileMenu = () => page.getByRole('button', { name: 'File menu' }).click();

  await page.goto(new URL('?mode=document', baseURL).href);
  await expect(source).toBeVisible();

  await rename.click();
  const nameInput = page.getByRole('textbox', { name: 'Document name' });
  await nameInput.fill('Cancelled title');
  await nameInput.press('Escape');
  await expect(nameInput).toHaveCount(0);
  await expect(rename).not.toContainText('Cancelled title');
  await rename.click();
  await page.getByRole('textbox', { name: 'Document name' }).fill('Journey Notes');
  await page.getByRole('textbox', { name: 'Document name' }).press('Enter');
  await expect(rename).toContainText('Journey Notes');

  await source.fill(draftSource);
  await fileMenu();
  const download = page.waitForEvent('download');
  await page.getByRole('menuitem', { name: /^Save(?! version)/ }).click();
  const saved = await download;
  expect(saved.suggestedFilename()).toBe('Journey Notes.tex');
  expect(await readFile(await saved.path(), 'utf8')).toBe(draftSource);

  await expect(page.getByText('Autosaved on this browser')).toBeVisible();
  const beforeReload = await readStoredWorkspace(page, baseURL);

  await page.reload();
  await expect(source).toHaveValue(draftSource);
  await expect(rename).toContainText('Journey Notes');
  await expect(page.locator('.latex-render-visual-editor')).toContainText('Draft one marker.');
  await expect(page.getByRole('dialog')).toHaveCount(0);
  await expect(page.getByText('Autosaved on this browser')).toBeVisible();
  expect(await readStoredWorkspace(page, baseURL)).toEqual(beforeReload);

  await page.getByRole('button', { name: 'Version history', exact: true }).click();
  const history = page.getByRole('dialog', { name: 'Version history' });
  await expect(history).toBeVisible();
  await history.getByRole('button', { name: 'Save version' }).click();
  await expect(history.getByRole('status')).toHaveText('Version saved.');
  await page.keyboard.press('Escape');
  await expect(history).toHaveCount(0);

  await source.fill(laterSource);
  await page.getByRole('button', { name: 'Version history', exact: true }).click();
  await history.getByRole('button', { name: /^Saved version/ }).last().click();
  await history.getByRole('button', { name: 'Restore version' }).click();
  await expect(source).toHaveValue(draftSource);

  await page.getByRole('button', { name: 'Version history', exact: true }).click();
  const savedVersions = history.getByRole('button', { name: /^Saved version/ });
  await expect(savedVersions).toHaveCount(2);
  await savedVersions.first().click();
  await history.getByRole('button', { name: 'Restore version' }).click();
  await expect(source).toHaveValue(laterSource);
}
