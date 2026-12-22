import { test } from '@playwright/test';
import { blockExternalRequests } from '../../support/documentJourney.js';
import { runHistoryDiffJourney } from '../../support/historyDiffJourney.js';

test('top-right history compares and restores an autosave checkpoint', async ({ page, context, baseURL }, testInfo) => {
  await blockExternalRequests(page, context, baseURL);
  await runHistoryDiffJourney(page, baseURL, testInfo);
});

test('history stays usable at a narrow viewport', async ({ page, context, baseURL }, testInfo) => {
  await page.setViewportSize({ width: 360, height: 800 });
  await blockExternalRequests(page, context, baseURL);
  await runHistoryDiffJourney(page, baseURL, testInfo);
  const viewport = await page.evaluate(() => ({ width: document.documentElement.clientWidth, scrollWidth: document.documentElement.scrollWidth }));
  test.expect(viewport.scrollWidth).toBeLessThanOrEqual(viewport.width);
});
