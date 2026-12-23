import { expect } from '@playwright/test';
import { blockExternalRequests } from './documentJourney.js';
import { ALLOWED_BLOCKED } from './wysiwygInsert.js';

export function sharingOffJourneys(test) {
  test('sharing is off: no share button in either editor, and a share link contacts nobody', async ({ page, context, baseURL }) => {
    const blocked = await blockExternalRequests(page, context, baseURL, new URL(baseURL).pathname);
    const requests = [];
    page.on('request', request => requests.push(request.url()));
    for (const query of ['', '?mode=document']) {
      await page.goto(new URL(query, baseURL).href);
      await expect(page.getByRole('textbox', { name: 'LaTeX source' })).toBeVisible();
      await expect(page.getByRole('button', { name: /share/i })).toHaveCount(0);
      await page.getByRole('button', { name: 'File menu' }).click();
      await expect(page.getByRole('menuitem', { name: /share/i })).toHaveCount(0);
      await page.keyboard.press('Escape');
    }
    const link = new URL('?mode=shared', baseURL);
    link.hash = new URLSearchParams({ service: 'http://127.0.0.1:9', kind: 'rooms', id: 'a'.repeat(32) }).toString();
    await page.goto(link.href);
    await expect(page.getByRole('heading', { name: 'Sharing is turned off' })).toBeVisible();
    await expect(page.getByRole('button')).toHaveCount(0);
    expect(requests.filter(url => new URL(url).port === '9' || /SharedWorkspace/.test(url))).toEqual([]);
    expect(blocked.filter(url => !ALLOWED_BLOCKED.has(url))).toEqual([]);
    await page.getByRole('link', { name: 'Open my editor' }).click();
    await expect(page.getByRole('navigation', { name: 'Project files' })).toBeVisible();
  });
}
