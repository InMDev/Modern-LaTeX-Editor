import { test, expect } from '@playwright/test';
import { blockExternalRequests, runDocumentJourney } from '../../support/documentJourney.js';

test('rename, autosave, automatic reopening and history on the Vite app', async ({ page, context, baseURL }) => {
  const blocked = await blockExternalRequests(page, context, baseURL);
  await runDocumentJourney(page, baseURL);
  const expectedFont = 'https://fonts.googleapis.com/css2?family=Source+Code+Pro:ital,wght@0,400;0,700;1,400;1,700&family=Source+Serif+Pro:ital,wght@0,400;0,700;1,400;1,700&display=swap';
  expect(blocked.every((url) => url === expectedFont)).toBe(true);
});
