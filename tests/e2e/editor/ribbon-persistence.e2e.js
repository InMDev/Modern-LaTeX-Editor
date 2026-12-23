import { test, expect } from '@playwright/test';
import { writeFile } from 'node:fs/promises';
import { blockExternalRequests } from '../../support/documentJourney.js';
import { ALLOWED_BLOCKED, doc, editor, literal, source } from '../../support/wysiwygInsert.js';

const blocked = new WeakMap();
const tab = (page, name) => page.getByRole('tab', { name, exact: true });
const panel = (page, name) => page.getByRole('tabpanel', { name, exact: true });
const button = (page, name) => page.getByRole('button', { name, exact: true });

test.use({ viewport: { width: 1920, height: 900 } });
test.beforeEach(async ({ page, context, baseURL }, testInfo) => {
  blocked.set(page, await blockExternalRequests(page, context, baseURL));
  await page.screenshot({ path: testInfo.outputPath('before-navigation.png') });
});
test.afterEach(async ({ page }, testInfo) => {
  const urls = blocked.get(page) || [];
  await writeFile(testInfo.outputPath('blocked-requests.json'), JSON.stringify(urls, null, 2));
  await page.screenshot({ path: testInfo.outputPath('after.png'), fullPage: true });
  expect(urls.filter((url) => !ALLOWED_BLOCKED.has(url))).toEqual([]);
});

test('an invalid saved ribbon tab recovers Home, including after an equation and reload', async ({ page, baseURL }) => {
  await page.addInitScript(() => {
    if (!sessionStorage.getItem('test-ribbon-seeded')) {
      localStorage.setItem('texure.ribbon.activeTab', 'obsolete-tab');
      localStorage.setItem('texure.ribbon.collapsed', 'false');
      sessionStorage.setItem('test-ribbon-seeded', 'true');
    }
  });
  await page.goto(new URL('?mode=document', baseURL).href);
  await expect(page).toHaveTitle('Modern LaTex');
  await expect(button(page, 'File menu')).toBeVisible();
  await expect(source(page)).toHaveValue(/Rich Text and Math Demo/);
  await expect(editor(page)).toBeVisible();
  await expect(tab(page, 'Home')).toHaveAttribute('aria-selected', 'true');
  await expect(panel(page, 'Home')).toBeVisible();
  await expect(button(page, 'Bold')).toBeVisible();
  await expect.poll(() => page.evaluate(() => localStorage.getItem('texure.ribbon.activeTab'))).toBe('home');

  await source(page).fill(doc('Before $x^2$ after.\n\nPlain paragraph.'));
  await expect(editor(page)).toContainText('Plain paragraph.');
  await editor(page).locator('.math-inline').click();
  await expect(panel(page, 'Equation')).toBeVisible();
  await editor(page).getByText('Plain paragraph.', { exact: true }).click();
  await expect(panel(page, 'Home')).toBeVisible();
  await expect(source(page)).toHaveValue(literal('$x^2$'));
  await page.reload();
  await expect(tab(page, 'Home')).toHaveAttribute('aria-selected', 'true');
  await expect(panel(page, 'Home')).toBeVisible();
});

for (const [key, name] of [['insert', 'Insert'], ['view', 'View']]) {
  test(`a valid saved ${name} ribbon tab is retained`, async ({ page, baseURL }) => {
    await page.addInitScript((value) => {
      localStorage.setItem('texure.ribbon.activeTab', value);
      localStorage.setItem('texure.ribbon.collapsed', 'false');
    }, key);
    await page.goto(new URL('?mode=document', baseURL).href);
    await expect(page).toHaveTitle('Modern LaTex');
    await expect(source(page)).toHaveValue(/Rich Text and Math Demo/);
    await expect(editor(page)).toBeVisible();
    await expect(tab(page, name)).toHaveAttribute('aria-selected', 'true');
    await expect(panel(page, name)).toBeVisible();
  });
}
