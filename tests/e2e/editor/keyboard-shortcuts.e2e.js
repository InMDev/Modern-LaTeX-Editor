import { expect, test } from '@playwright/test';
import { blockExternalRequests } from '../../support/documentJourney.js';
import { SAMPLE, caretAfter, editor, literal, rebuildVisual, seed, selectText, source } from '../../support/wysiwygInsert.js';

const styles = [
  ['b', 'Bold', 'textbf'],
  ['i', 'Italic', 'textit'],
  ['u', 'Underline', 'underline'],
];

for (const [platform, modifier] of [['MacIntel', 'Meta'], ['Win32', 'Control']]) {
  test.describe(platform, () => {
    test.beforeEach(async ({ page, context, baseURL }) => {
      await blockExternalRequests(page, context, baseURL);
      await page.addInitScript((value) => Object.defineProperty(navigator, 'platform', { get: () => value }), platform);
      await page.goto(new URL('?mode=document', baseURL).href);
      await seed(page, SAMPLE + '\n\nUnchanged paragraph.');
    });

    test('formatting shortcuts toggle a selection and undo or redo a single edit', async ({ page }) => {
      const before = await source(page).inputValue();
      const redo = page.getByRole('button', { name: 'Redo', exact: true });
      await expect(redo).toHaveAttribute('aria-keyshortcuts', modifier === 'Meta' ? 'Meta+Shift+Z' : 'Control+Shift+Z Control+Y');
      for (const [key, label, macro] of styles) {
        const button = page.getByRole('button', { name: label, exact: true });
        await expect(button).toHaveAttribute('aria-keyshortcuts', `${modifier}+${key.toUpperCase()}`);
        await expect(button).toHaveAttribute('title', `${label} (${modifier === 'Meta' ? 'Cmd' : 'Ctrl'}+${key.toUpperCase()})`);
        await selectText(page, 'sample');
        await page.keyboard.press(`${modifier}+${key}`);
        await expect(button).toHaveAttribute('aria-pressed', 'true');
        await expect(source(page)).toHaveValue(literal(`Insert \\${macro}{sample} paragraph.`));
        expect(await page.evaluate(() => getSelection().toString())).toBe('sample');
        const formatted = await source(page).inputValue();
        await page.keyboard.press(`${modifier}+z`);
        await expect(source(page)).toHaveValue(before);
        await expect(button).toHaveAttribute('aria-pressed', 'false');
        await page.keyboard.press(modifier === 'Control' ? 'Control+y' : 'Meta+Shift+z');
        await expect(source(page)).toHaveValue(formatted);
        await expect(button).toHaveAttribute('aria-pressed', 'true');
        await page.keyboard.press(`${modifier}+${key}`);
        await expect(button).toHaveAttribute('aria-pressed', 'false');
        await expect(source(page)).toHaveValue(literal(SAMPLE));
        await expect(source(page)).not.toHaveValue(literal(`\\${macro}{sample}`));
        await page.keyboard.press(`${modifier}+z`);
        await page.keyboard.press(`${modifier}+z`);
        await expect(source(page)).toHaveValue(before);
      }
      await expect(editor(page).locator('p').last()).toHaveText('Unchanged paragraph.');
    });

    test('typing shortcuts can be toggled before typing and separate undo groups', async ({ page }) => {
      for (const [key, label, macro] of styles) {
        await caretAfter(page, SAMPLE);
        const before = await source(page).inputValue();
        const button = page.getByRole('button', { name: label, exact: true });
        await page.keyboard.press(`${modifier}+${key}`);
        await expect(button).toHaveAttribute('aria-pressed', 'true');
        await expect(source(page)).toHaveValue(before);
        await page.keyboard.type('styled');
        await page.keyboard.press(`${modifier}+${key}`);
        await page.keyboard.type('plain');
        await expect(source(page)).toHaveValue(literal(`${SAMPLE}\\${macro}{styled}plain`));
        await page.keyboard.press(`${modifier}+z`);
        await expect(source(page)).toHaveValue(literal(`\\${macro}{styled}`));
        await expect(source(page)).not.toHaveValue(/plain/);
        await page.keyboard.press(`${modifier}+z`);
        await expect(source(page)).toHaveValue(before);
        await page.keyboard.press(`${modifier}+Shift+z`);
        await expect(source(page)).toHaveValue(literal(`\\${macro}{styled}`));
        await rebuildVisual(page);
        await expect(editor(page)).toContainText(SAMPLE + 'styled');
        await seed(page, SAMPLE + '\n\nUnchanged paragraph.');
      }
    });

    test('undo restores a backward selection and keeps the earlier style', async ({ page }) => {
      await selectText(page, 'sample');
      await page.keyboard.press(`${modifier}+b`);
      const bold = await source(page).inputValue();
      await page.evaluate(() => {
        const sel = getSelection();
        const range = sel.getRangeAt(0);
        sel.setBaseAndExtent(range.endContainer, range.endOffset, range.startContainer, range.startOffset);
      });
      await page.keyboard.press(`${modifier}+i`);
      for (const name of ['Bold', 'Italic']) {
        await expect(page.getByRole('button', { name, exact: true })).toHaveAttribute('aria-pressed', 'true');
      }
      await page.keyboard.press(`${modifier}+z`);
      await expect(source(page)).toHaveValue(bold);
      expect(await page.evaluate(() => {
        const selection = getSelection();
        return [selection.toString(), selection.direction];
      })).toEqual(['sample', 'backward']);
      await page.keyboard.type('replacement');
      const replacement = await source(page).inputValue();
      await page.keyboard.press(`${modifier}+Shift+z`);
      await expect(source(page)).toHaveValue(replacement);
      await expect(source(page)).toHaveValue(literal('\\textbf{replacement}'));
    });

    test('code editing keeps its own text literal and supports undo from the code field', async ({ page }) => {
      await seed(page, `${SAMPLE}\n\n\\begin{lstlisting}\nexample\n\\end{lstlisting}`);
      const code = editor(page).getByRole('textbox', { name: 'Code', exact: true });
      await code.focus();
      await code.press(`${modifier}+b`);
      await expect(code).toBeFocused();
      await code.evaluate((field) => field.select());
      await page.keyboard.insertText('replacement');
      await expect(source(page)).toHaveValue(literal('\\begin{lstlisting}\nreplacement\n\\end{lstlisting}'));
      await code.press(`${modifier}+z`);
      await expect(code).toHaveValue('example');
      await expect(source(page)).toHaveValue(literal(SAMPLE));
      await expect(source(page)).not.toHaveValue(/\\textbf/);
    });
  });
}
