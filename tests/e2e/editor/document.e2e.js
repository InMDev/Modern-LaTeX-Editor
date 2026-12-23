import { test, expect } from '@playwright/test';
import { blockExternalRequests, runDocumentJourney } from '../../support/documentJourney.js';

test('rename, autosave, automatic reopening and history on the Vite app', async ({ page, context, baseURL }) => {
  const blocked = await blockExternalRequests(page, context, baseURL);
  await runDocumentJourney(page, baseURL);
  expect(blocked).toEqual([]);
});
