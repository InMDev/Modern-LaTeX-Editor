import { test, expect } from '@playwright/test';
import { writeFile } from 'node:fs/promises';
import { blockExternalRequests } from '../../support/documentJourney.js';

// PDF preview is compiled out of the default build (ENABLE_PDF_VIEW = false in src/App.jsx), so
// this journey guards that none of its controls leak into any view; it cannot drive a live preview.
const source = (page) => page.getByRole('textbox', { name: 'LaTeX source' });
const editor = (page) => page.locator('.latex-render-visual-editor[contenteditable="true"]');
const button = (page, name) => page.getByRole('button', { name, exact: true });
const viewGroup = (page) => page.getByRole('group', { name: 'Editor view' });

async function expectNoPdfPreviewControls(page) {
  await expect(viewGroup(page).getByRole('button')).toHaveText(['Source', 'Split', 'Visual']);
  await expect(page.getByLabel('Preview mode')).toHaveCount(0);
  await expect(page.getByRole('button', { name: 'PDF', exact: true })).toHaveCount(0);
  await expect(page.getByRole('checkbox', { name: 'Auto Compile' })).toHaveCount(0);
  await expect(page.getByText('Auto Compile', { exact: true })).toHaveCount(0);
  await expect(page.getByRole('button', { name: /^Refresh$/ })).toHaveCount(0);
  await expect(page.getByTitle('Refresh PDF preview')).toHaveCount(0);
  await expect(page.getByText('PDF Preview', { exact: true })).toHaveCount(0);
  await expect(page.getByText('No PDF rendered yet')).toHaveCount(0);
  await expect(page.locator('iframe[title="PDF Preview"]')).toHaveCount(0);
}

const blockedByPage = new WeakMap();
test.use({ viewport: { width: 1920, height: 900 } });
test.beforeEach(async ({ page, context, baseURL }, testInfo) => {
  blockedByPage.set(page, await blockExternalRequests(page, context, baseURL));
  await page.goto(new URL('?mode=document', baseURL).href);
  await expect(page).toHaveTitle('Modern LaTex');
  await expect(button(page, 'File menu')).toBeVisible();
  await expect(button(page, 'Split')).toBeVisible();
  await expect(source(page)).toHaveValue(/Rich Text and Math Demo/);
  await expect(editor(page)).toBeVisible();
  await page.screenshot({ path: testInfo.outputPath('before.png'), fullPage: true });
});
test.afterEach(async ({ page }, testInfo) => {
  await page.screenshot({ path: testInfo.outputPath('after.png'), fullPage: true });
  await writeFile(testInfo.outputPath('source.tex'), await source(page).inputValue().catch(() => ''));
  const body = Buffer.from(JSON.stringify(blockedByPage.get(page) || [], null, 2));
  await testInfo.attach('blocked-requests', { body, contentType: 'application/json' });
  await writeFile(testInfo.outputPath('blocked-requests.json'), body);
});

test('default build offers no PDF preview mode, Auto Compile or Refresh in any editor view', async ({ page }, testInfo) => {
  await expect(button(page, 'Split')).toHaveAttribute('aria-pressed', 'true');
  await expectNoPdfPreviewControls(page);

  for (const view of ['Source', 'Visual', 'Split']) {
    await button(page, view).click();
    await expect(button(page, view)).toHaveAttribute('aria-pressed', 'true');
    if (view === 'Source') await expect(editor(page)).toHaveCount(0);
    else await expect(editor(page)).toBeVisible();
    await expectNoPdfPreviewControls(page);
    await page.screenshot({ path: testInfo.outputPath(`view-${view.toLowerCase()}.png`), fullPage: true });
  }
});
