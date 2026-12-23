import { expect } from '@playwright/test';

export const layoutPanel = page => page.getByRole('tabpanel', { name: 'Layout' });

export async function openLayout(page) {
  await page.getByRole('tab', { name: 'Layout', exact: true }).click();
  await expect(layoutPanel(page)).toBeVisible();
}

export async function choose(page, menu, item) {
  await layoutPanel(page).getByRole('button', { name: menu, exact: true }).click();
  await page.getByRole('menu').locator('[role^="menuitem"]').filter({ hasText: item }).first().click();
  await expect(page.getByRole('menu')).toHaveCount(0);
}

export async function customMargins(page, margins) {
  await choose(page, 'Margins', 'Custom margins…');
  const dialog = page.getByRole('dialog', { name: 'Page Setup' });
  for (const [side, value] of Object.entries(margins)) await dialog.getByLabel(side + ' margin (in)', { exact: true }).fill(value);
  await dialog.getByRole('button', { name: 'OK', exact: true }).click();
  await expect(dialog).toHaveCount(0);
}
