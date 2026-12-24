import { test, expect } from '@playwright/test';
import { blockExternalRequests } from '../../support/documentJourney.js';

// Without a line in the page, Firefox draws the caret of a document with columns at the top edge of the paper.
for (const options of ['', '[twocolumn]']) {
  test(`an empty page ${options && 'with columns '}always has a line for the caret`, async ({ page, context, baseURL }) => {
    await blockExternalRequests(page, context, baseURL);
    await page.goto(new URL('?mode=document', baseURL).href);
    const source = page.getByRole('textbox', { name: 'LaTeX source', exact: true });
    const visual = page.locator('.latex-render-visual-editor[contenteditable="true"]');
    const caretLine = () => visual.evaluate(root => {
      const at = getSelection().anchorNode;
      return (at.nodeType === 1 ? at : at.parentNode).closest('.latex-render-visual-editor > *')?.nodeName;
    });
    const empty = `\\documentclass${options}{article}\n\\begin{document}\n\n\\end{document}`;

    await source.fill(empty);
    await expect(visual.locator('> p')).toHaveCount(1);
    expect(await source.inputValue()).toBe(empty);
    await visual.click();
    expect(await caretLine()).toBe('P');

    await page.keyboard.type('Hello');
    await expect(source).toHaveValue(/\\begin\{document\}\n\nHello\n\n\\end/);
    await page.keyboard.press('ControlOrMeta+z');
    await expect(source).toHaveValue(empty);
    expect(await caretLine()).toBe('P');

    await source.fill(empty.replace('\n\n', '\n\nText\n\nMore\n\n'));
    await visual.click();
    for (let i = 0; i < 2; i++) {
      await page.keyboard.press('ControlOrMeta+a');
      await page.keyboard.press('Backspace');
      await expect(visual).toHaveText('');
      expect(await caretLine()).toBe('P');
    }
    await page.keyboard.type('Again');
    await expect(source).toHaveValue(/\n\nAgain\n\n\\end/);
  });
}
