import { test, expect } from '@playwright/test';
import { blockExternalRequests } from '../../support/documentJourney.js';

const paragraphs = Array.from({ length: 120 }, (_, i) =>
  `Paragraph ${i} has \\textbf{bold} text and $a_${i % 9}^2$. ` + 'Plain words fill the line. '.repeat(8).trim());
// Laid out as the page writes it, so that an edit on the page changes nothing else.
const documentText = `\\documentclass{article}\n\\begin{document}\n\n${paragraphs.join('\n\n')}\n\nTarget word\n\nLast paragraph.\n\n\\end{document}`;

let source, visual;
test.beforeEach(async ({ page, context, baseURL }) => {
  await blockExternalRequests(page, context, baseURL);
  await page.goto(new URL('?mode=document', baseURL).href);
  source = page.getByRole('textbox', { name: 'LaTeX source', exact: true });
  visual = page.locator('.latex-render-visual-editor[contenteditable="true"]');
  await source.fill(documentText);
  await expect(visual).toContainText('Last paragraph.');
});

// Types on the page as fast as it redraws, so the pause that updates the source box cannot pass in between.
const typeOnPage = (page, keys, thenFocusSource) => page.evaluate(async ([keys, thenFocusSource]) => {
  const root = document.querySelector('.latex-render-visual-editor');
  const box = document.querySelector('textarea[aria-label="LaTeX source"]');
  const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
  while (walker.nextNode() && !walker.currentNode.data.includes('Target word'));
  root.focus();
  getSelection().collapse(walker.currentNode, walker.currentNode.data.indexOf('Target word') + 'Target word'.length);
  for (const key of keys) {
    document.execCommand('insertText', false, key);
    await new Promise(requestAnimationFrame);
  }
  const highlight = document.querySelector('.source-editor__highlight').textContent;
  const before = box.value;
  if (thenFocusSource) box.focus();
  return { highlight, before, after: box.value, focused: document.activeElement === root };
}, [keys, thenFocusSource]);

test('typing on the page shows in the source at once and reaches the source box after a pause', async ({ page }) => {
  const typed = await typeOnPage(page, 'abcde');
  expect(typed.highlight).toContain('Target wordabcde');
  expect(typed.before).toBe(documentText);
  await expect(source).toHaveValue(documentText.replace('Target word', 'Target wordabcde'));
  await expect(visual).toBeFocused();

  await page.keyboard.type('f');
  await page.keyboard.press('ControlOrMeta+z');
  await expect(source).toHaveValue(documentText);
});

test('moving to the source box before the pause loses nothing', async ({ page }) => {
  const typed = await typeOnPage(page, 'abc', true);
  const expected = documentText.replace('Target word', 'Target wordabc');
  expect(typed.before).toBe(documentText);
  expect(typed.after).toBe(expected);

  await source.evaluate(box => {
    const at = box.value.indexOf('Target wordabc') + 'Target wordabc'.length;
    box.setSelectionRange(at, at);
  });
  await page.keyboard.type(' and more');
  await expect(source).toHaveValue(documentText.replace('Target word', 'Target wordabc and more'));
  await expect(visual).toContainText('Target wordabc and more');
});

test('a change on the page keeps the caret of the source box at its text', async ({ page }) => {
  await source.evaluate(box => {
    const at = box.value.indexOf('Last paragraph.');
    box.setSelectionRange(at, at + 4);
  });
  await typeOnPage(page, 'abc');
  await expect(source).toHaveValue(/Target wordabc/);
  expect(await source.evaluate(box => box.value.slice(box.selectionStart, box.selectionEnd))).toBe('Last');
});

test('typing in the source redraws only the block that changed', async ({ page }) => {
  const blocks = await visual.evaluate(root => {
    window.before = [...root.children];
    window.redrawn = new Set();
    new MutationObserver(records => {
      for (const { target } of records) {
        let block = target;
        while (block !== root && block.parentNode !== root) block = block.parentNode;
        window.redrawn.add(block === root ? 'page' : block.textContent.slice(0, 11));
      }
    }).observe(root, { childList: true, subtree: true, characterData: true });
    return root.children.length;
  });
  expect(blocks).toBeGreaterThan(100);
  await source.evaluate(box => {
    box.focus();
    const at = box.value.indexOf('Target word') + 'Target word'.length;
    box.setSelectionRange(at, at);
  });
  await page.keyboard.type('xyz');
  await expect(visual).toContainText('Target wordxyz');
  expect(await visual.evaluate(root => ({
    kept: window.before.every((block, i) => block === root.children[i]), redrawn: [...window.redrawn],
  }))).toEqual({ kept: true, redrawn: ['Target word'] });
});

for (const [name, latex] of [
  ['custom LaTeX', '\\mycommand{alpha}'],
  ['code', '\\begin{verbatim}\nalpha\n\\end{verbatim}'],
  ['comment', '% alpha'],
]) {
  test(`a ${name} field follows the source again after typing in it`, async ({ page }) => {
    await source.fill(`\\documentclass{article}\n\\begin{document}\n\nFirst.\n\n${latex}\n\nLast.\n\n\\end{document}`);
    const field = visual.locator('textarea');
    const original = await field.inputValue();
    await field.evaluate(box => {
      box.focus();
      const at = box.value.indexOf('alpha') + 'alpha'.length;
      box.setSelectionRange(at, at);
    });
    await page.keyboard.type('Z');
    await expect(source).toHaveValue(/Z/);
    const changed = await source.inputValue();
    await source.fill(changed.replace('Z', ''));
    await expect(field).toHaveValue(original);
    await source.fill(changed);
    await expect(field).toHaveValue(original.replace('alpha', 'alphaZ'));
  });
}

test.describe('in a project', () => {
  const file = (page, name) => page.getByRole('navigation', { name: 'Project files' }).getByRole('button', { name, exact: true });
  test.beforeEach(async ({ page, baseURL }) => {
    await page.goto(new URL('?mode=project', baseURL).href);
    await page.getByLabel('Import project files').setInputFiles([
      { name: 'main.tex', mimeType: 'text/plain', buffer: Buffer.from(documentText) },
      { name: 'one.tex', mimeType: 'text/plain', buffer: Buffer.from('One is short.\n') },
      { name: 'refs.bib', mimeType: 'text/plain', buffer: Buffer.from('@article{key1, title={T}, author={A}, year={2020}}\n') },
    ]);
  });

  test('a long file is in the source box as soon as it opens', async ({ page }) => {
    await file(page, 'one.tex').click();
    await expect(source).toHaveValue('One is short.\n');
    const seen = await file(page, 'main.tex').evaluate(async button => {
      button.click();
      const highlight = () => document.querySelector('.source-editor__highlight')?.textContent ?? '';
      while (!highlight().startsWith('\\documentclass')) await new Promise(requestAnimationFrame);
      return document.querySelector('textarea[aria-label="LaTeX source"]').value;
    });
    expect(seen).toBe(documentText);
  });

  test('a citation added right after typing on the page goes to the source caret', async ({ page }) => {
    await file(page, 'main.tex').click();
    await expect(source).toHaveValue(documentText);
    await source.evaluate(box => {
      const at = box.value.indexOf('Last paragraph.') + 'Last paragraph.'.length;
      box.setSelectionRange(at, at);
    });
    await typeOnPage(page, 'abcdef');
    await page.evaluate(async () => {
      const press = async find => {
        while (!find()) await new Promise(requestAnimationFrame);
        find().dispatchEvent(new PointerEvent('pointerdown', { bubbles: true }));
        find().click();
      };
      const named = (role, text) => () => [...document.querySelectorAll(role)].find(item => item.textContent.includes(text));
      await press(() => document.querySelector('button[aria-label="File menu"]') ?? named('button', 'File')());
      await press(named('[role=menuitem]', 'Bibliography'));
    });
    await page.getByRole('button', { name: 'Insert citation key1' }).click();
    await expect(source).toHaveValue(/Target wordabcdef\n\nLast paragraph\.\s?\\cite\{key1\}/);
  });
});
