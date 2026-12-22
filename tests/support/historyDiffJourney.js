import { expect } from '@playwright/test';

export async function runHistoryDiffJourney(page, baseURL, testInfo) {
  const previous = '% Header\nOld source line\n% Footer\n';
  const current = '% Header\nNew source line\n% Footer\n';
  await page.goto(baseURL);
  const source = page.getByRole('textbox', { name: 'LaTeX source' });
  await source.fill(previous);
  await expect(page.getByText('Autosaved on this browser')).toBeVisible();
  await source.fill(current);
  await expect(page.getByText('Autosaved on this browser')).toBeVisible();

  const trigger = page.getByRole('button', { name: 'Version history', exact: true });
  await expect(trigger).toBeVisible({ timeout: 3000 });
  await trigger.focus();
  await page.keyboard.press('Enter');
  const history = page.getByRole('dialog', { name: 'Version history' });
  await expect(history).toBeVisible();
  await expect(history.getByRole('button', { name: /Latest autosave/ })).toHaveAttribute('aria-pressed', 'true');
  await expect(history.getByText('No source changes.')).toBeVisible();
  await history.getByRole('button', { name: /^Autosave checkpoint/ }).click();
  const compare = history.getByRole('region', { name: 'Source diff' });
  await expect(compare.getByText('Old source line', { exact: true })).toBeVisible();
  await expect(compare.getByText('New source line', { exact: true })).toBeVisible();
  await expect(history.getByText('1 addition')).toBeVisible();
  await expect(history.getByText('1 deletion')).toBeVisible();
  await page.screenshot({ path: testInfo.outputPath('history-diff.png') });
  await page.keyboard.press('Escape');
  await expect(trigger).toBeFocused();

  await trigger.click();
  await history.getByRole('button', { name: /^Autosave checkpoint/ }).click();
  await history.getByRole('button', { name: 'Restore version', exact: true }).click();
  await expect(history).toHaveCount(0);
  await expect(source).toHaveValue(previous);
  await page.reload();
  await page.getByRole('dialog', { name: 'Recover document' }).getByRole('button', { name: 'Restore draft' }).click();
  await expect(source).toHaveValue(previous);
}
