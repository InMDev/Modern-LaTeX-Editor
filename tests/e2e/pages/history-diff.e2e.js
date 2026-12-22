import { test } from '@playwright/test';
import { blockExternalRequests } from '../../support/documentJourney.js';
import { runHistoryDiffJourney } from '../../support/historyDiffJourney.js';

const basePath = process.env.TEXURE_PAGES_BASE_PATH || '/Modern-LaTeX-Editor/';

test('top-right history compares and restores an autosave checkpoint on Pages', async ({ page, context, baseURL }, testInfo) => {
  await blockExternalRequests(page, context, baseURL, basePath);
  await runHistoryDiffJourney(page, baseURL, testInfo);
});
