import { test, expect } from '@playwright/test';
import { blockExternalRequests } from '../../support/documentJourney';
import { bibliographyJourneys } from '../../support/bibliographyJourney';

bibliographyJourneys(test);

test('a bibliography with no citations still compiles the document', async ({ page, context, baseURL }) => {
  test.setTimeout(180000);
  await blockExternalRequests(page, context, baseURL);
  await page.goto('?mode=project');
  const file = (name, content) => ({ name, mimeType: 'text/plain', buffer: Buffer.from(content) });
  await page.getByLabel('Import project files').setInputFiles([file('main.tex', '\\documentclass{article}\n\\begin{document}\nEmpty bibliography text.\n\\bibliographystyle{plain}\\bibliography{refs}\n\\end{document}'), file('refs.bib', '@book{x,title={Uncited}}')]);
  await page.getByRole('button', { name: 'Preview PDF' }).click();
  await expect(page.getByRole('link', { name: 'Download PDF' })).toBeVisible({ timeout: 120000 });
});
