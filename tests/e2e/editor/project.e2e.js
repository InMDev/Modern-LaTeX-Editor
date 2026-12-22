import { test, expect } from '@playwright/test';
import { runProjectJourney } from '../../support/projectJourney';

test('project opens a folder, searches, manages files, recovers, builds its nested root and exports original bytes', runProjectJourney);

test('project recovery rejects a stale tab and preserves both copies for export', async ({ page, context, baseURL }) => {
  await page.goto(baseURL + '/?mode=project');
  await page.getByRole('button', { name: 'Add file', exact: true }).click();
  await page.getByLabel('File path').fill('main.tex');
  await page.getByRole('button', { name: 'Create file' }).click();
  const source = p => p.getByRole('textbox', { name: 'LaTeX source' });
  await source(page).fill('original');
  await expect(page.getByRole('status')).toContainText('Saved on this browser');
  const other = await context.newPage();
  await other.goto(page.url());
  await expect(source(other)).toHaveValue('original');
  await source(page).fill('newer');
  await expect(page.getByRole('status')).toContainText('Saved on this browser');
  await source(other).fill('stale');
  await expect(other.getByRole('alert').first()).toContainText('Another tab saved a newer project');
  await expect(source(other)).toHaveValue('stale');
  await expect(other.getByRole('button', { name: 'Export project' })).toBeEnabled();
  await page.reload();
  await expect(source(page)).toHaveValue('newer');
});
