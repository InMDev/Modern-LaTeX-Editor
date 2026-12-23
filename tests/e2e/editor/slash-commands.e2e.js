import { test, expect } from '@playwright/test';
import { blockExternalRequests } from '../../support/documentJourney.js';

const source = page => page.getByRole('textbox', { name: 'LaTeX source' });
const visual = page => page.getByRole('textbox', { name: 'Visual editor' });
const menu = page => page.getByRole('listbox', { name: 'Insert block' });

test.beforeEach(async ({ page, context, baseURL }) => {
  await blockExternalRequests(page, context, baseURL);
  await page.goto(new URL('?mode=document', baseURL).href);
  await source(page).fill('\\documentclass{article}\n\\begin{document}\nNeighbor\n\\end{document}');
  await visual(page).getByText('Neighbor').click();
  await page.keyboard.press('End');
  await page.keyboard.press('Enter');
});

test('slash menu chooses a code block with arrows, focuses it, and leaves code slashes literal', async ({ page }) => {
  await page.keyboard.type('/');
  await expect(menu(page).getByRole('option')).toHaveCount(3);
  await page.keyboard.press('ArrowDown');
  await expect(menu(page).getByRole('option', { name: 'Code block' })).toHaveAttribute('aria-selected', 'true');
  await page.keyboard.press('Enter');
  const code = page.getByRole('textbox', { name: 'Code', exact: true });
  await expect(code).toBeFocused();
  await page.keyboard.type('/path/to/file');
  await expect(menu(page)).toHaveCount(0);
  await expect(source(page)).toHaveValue(/Neighbor[\s\S]*\\begin\{lstlisting\}[\s\S]*\/path\/to\/file/);
});

test('filtered slash equation opens its field and preserves division in the resulting math', async ({ page }) => {
  await page.keyboard.type('/eq');
  await expect(menu(page).getByRole('option')).toHaveCount(1);
  await menu(page).getByRole('option', { name: 'Equation' }).click();
  const equation = visual(page).locator('.math-block textarea');
  await expect(equation).toBeFocused();
  await page.keyboard.type('x/y');
  await expect(menu(page)).toHaveCount(0);
  await page.keyboard.press('Enter');
  await expect(source(page)).toHaveValue(/\\\[\s*x\/y\s*\\\]/);
});

test('replaces only the page-break prefix and supports undo', async ({ page }) => {
  await page.keyboard.type('Keep me');
  for (const _ of 'Keep me') await page.keyboard.press('ArrowLeft');
  await page.keyboard.type('/page');
  await page.keyboard.press('Enter');
  await expect(source(page)).toHaveValue(/Neighbor[\s\S]*\\newpage[\s\S]*Keep me/);
  await page.keyboard.press('ControlOrMeta+z');
  await expect(source(page)).toHaveValue(/\/pageKeep me/);
  await expect(source(page)).not.toHaveValue(/\\newpage/);
  await page.keyboard.press('ControlOrMeta+Shift+z');
  await expect(source(page)).toHaveValue(/\\newpage/);
  await page.keyboard.type('Following');
  await expect(source(page)).toHaveValue(/\\newpage[\s\S]*Following[\s\S]*Keep me/);
});

test('Escape, URL paths, source typing, and a slash in prose stay literal', async ({ page }) => {
  await page.keyboard.type('/cob');
  await expect(menu(page)).toHaveCount(0);
  await page.keyboard.press('Backspace');
  await expect(menu(page).getByRole('option', { name: 'Code block' })).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(menu(page)).toHaveCount(0);
  await page.keyboard.type(' stays. https://example.org/a/b');
  await expect(source(page)).toHaveValue(/\/co stays\. https:\/\/example\.org\/a\/b/);
  await page.keyboard.press('Enter');
  await page.keyboard.type('/usr/local');
  await expect(menu(page)).toHaveCount(0);
  await expect(source(page)).toHaveValue(/\/usr\/local/);
  await source(page).fill('/code');
  await expect(menu(page)).toHaveCount(0);
});


test('keeps slashes literal inside inline code, links and composed text', async ({ page }) => {
  await source(page).fill('\\texttt{word} then \\href{https://example.org}{site}');
  const editor = visual(page);
  for (const selector of ['code', 'a']) {
    await editor.locator(selector).evaluate(el => {
      el.closest('[contenteditable=true]').focus();
      getSelection().collapse(el.firstChild, 1);
    });
    await page.keyboard.type('/');
    await expect(menu(page)).toHaveCount(0);
  }
  await expect(source(page)).toHaveValue(/w\/ord/);
  await expect(source(page)).toHaveValue(/s\/ite/);
  await editor.evaluate(root => {
    root.innerHTML = '<p>/</p>';
    root.focus();
    getSelection().collapse(root.firstChild.firstChild, 1);
    root.dispatchEvent(new InputEvent('input', { bubbles: true, inputType: 'insertCompositionText', data: '/', isComposing: true }));
  });
  await expect(menu(page)).toHaveCount(0);
});
