import { expect } from '@playwright/test';

export const ALLOWED_BLOCKED = new Set([
  'https://fonts.googleapis.com/css2?family=Source+Code+Pro:ital,wght@0,400;0,700;1,400;1,700&family=Source+Serif+Pro:ital,wght@0,400;0,700;1,400;1,700&display=swap',
]);

export const SAMPLE = 'Insert sample paragraph.';
export const doc = (body) => `\\documentclass{article}\n\\begin{document}\n${body}\n\\end{document}`;

// 1x1 opaque PNG generated for this suite; never fetched from the network.
export const syntheticPng = {
  name: 'synthetic-pixel.png',
  mimeType: 'image/png',
  buffer: Buffer.from(
    'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==',
    'base64',
  ),
};

export const editor = (page) => page.locator('.latex-render-visual-editor[contenteditable="true"]');
export const source = (page) => page.getByRole('textbox', { name: 'LaTeX source' });
export const insertPanel = (page) => page.getByRole('tabpanel', { name: 'Insert' });
export const equationPanel = (page) => page.getByRole('tabpanel', { name: 'Equation' });
export const literal = (text) => new RegExp(text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'));

export const insertButtons = {
  footnote: 'Insert footnote',
  inlineEquation: /^Inline Equation/,
  displayEquation: /^Display Equation/,
  inlineCode: 'Inline Code',
  codeBlock: 'Code Block',
  hspace: /^Horizontal Space/,
  vspace: /^Vertical Space/,
  pageBreak: /^Page Break/,
  link: 'Link',
  image: 'Image',
};

export function insertButton(page, key) {
  const name = insertButtons[key];
  return insertPanel(page).getByRole('button', typeof name === 'string' ? { name, exact: true } : { name });
}

export async function seed(page, body = SAMPLE) {
  await source(page).fill(doc(body));
  await expect(editor(page)).toContainText(SAMPLE);
}

export async function caretAfter(page, text) {
  await editor(page).evaluate((root, value) => {
    root.focus();
    const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
    while (walker.nextNode()) {
      const node = walker.currentNode;
      const at = node.data.indexOf(value);
      if (at < 0) continue;
      window.getSelection().collapse(node, at + value.length);
      return;
    }
    throw new Error(`Text not found: ${value}`);
  }, text);
}

export async function selectText(page, text) {
  await editor(page).evaluate((root, value) => {
    root.focus();
    const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
    while (walker.nextNode()) {
      const node = walker.currentNode;
      const at = node.data.indexOf(value);
      if (at < 0) continue;
      window.getSelection().setBaseAndExtent(node, at, node, at + value.length);
      return;
    }
    throw new Error(`Text not found: ${value}`);
  }, text);
}

export async function openInsertTab(page) {
  const tab = page.getByRole('tab', { name: 'Insert', exact: true });
  await tab.click();
  await expect(tab).toHaveAttribute('aria-selected', 'true');
  await expect(insertPanel(page)).toBeVisible();
}

export async function rebuildVisual(page) {
  await page.getByRole('button', { name: 'Source', exact: true }).click();
  await expect(editor(page)).toHaveCount(0);
  await page.getByRole('button', { name: 'Split', exact: true }).click();
  await expect(editor(page)).toBeVisible();
}

export function modal(page, heading) {
  return page.locator('div.fixed.inset-0').filter({ has: page.getByText(heading, { exact: true }) });
}

export const caretOf = (locator) => locator.evaluate((el) => [el.selectionStart, el.selectionEnd]);
