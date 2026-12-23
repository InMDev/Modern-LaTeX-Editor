import { test, expect } from '@playwright/test';
import { blockExternalRequests, runDocumentJourney } from '../../support/documentJourney.js';

const basePath = process.env.TEXURE_PAGES_BASE_PATH || '/Modern-LaTeX-Editor/';

test('rename, autosave, automatic reopening and history on the Pages build', async ({ page, context, baseURL }) => {
  const blocked = await blockExternalRequests(page, context, baseURL, basePath);
  await runDocumentJourney(page, baseURL);
  expect(blocked).toEqual([]);
});
