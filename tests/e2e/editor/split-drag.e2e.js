import { test, expect } from '@playwright/test';
import { writeFile } from 'node:fs/promises';
import { blockExternalRequests } from '../../support/documentJourney.js';

const doc = (body) => `\\documentclass{article}\n\\begin{document}\n${body}\n\\end{document}`;
const SEEDED = doc('Split drag marker paragraph.\n\nKeep \\textbf{bold words} and $x^2$ here.');
const source = (page) => page.getByRole('textbox', { name: 'LaTeX source' });
const editor = (page) => page.locator('.latex-render-visual-editor[contenteditable="true"]');
const button = (page, name) => page.getByRole('button', { name, exact: true });
const divider = (page) => page.getByRole('separator', { name: 'Resize split panes' });

// Pane geometry is read from the divider's siblings so the test measures what the user sees.
const layout = (page) => divider(page).evaluate((sep) => {
  const box = (el) => el.getBoundingClientRect();
  const container = box(sep.parentElement);
  const left = box(sep.previousElementSibling);
  const right = box(sep.nextElementSibling);
  return {
    containerLeft: container.left,
    containerWidth: container.width,
    leftWidth: left.width,
    rightLeft: right.left,
    rightWidth: right.width,
    dividerLeft: box(sep).left,
    dividerWidth: box(sep).width,
    rightOverflow: right.right - container.right,
  };
});

async function dividerCenter(page) {
  const b = await divider(page).boundingBox();
  return { x: b.x + b.width / 2, y: b.y + b.height / 2 };
}

const expectLeftShare = async (page, pct) => {
  await expect.poll(async () => {
    const l = await layout(page);
    return Math.round((l.leftWidth / l.containerWidth) * 1000) / 10;
  }).toBeCloseTo(pct, 0);
};

async function expectDocumentIntact(page) {
  await expect(source(page)).toHaveValue(SEEDED);
  await expect(editor(page)).toContainText('Split drag marker paragraph.');
  await expect(editor(page).getByText('bold words', { exact: true })).toHaveCSS('font-weight', '700');
  await expect(editor(page).locator('.math-inline .katex')).toHaveCount(1);
}

const blockedByPage = new WeakMap();
test.use({ viewport: { width: 1600, height: 900 } });
test.beforeEach(async ({ page, context, baseURL }, testInfo) => {
  blockedByPage.set(page, await blockExternalRequests(page, context, baseURL));
  await page.goto(new URL('?mode=document', baseURL).href);
  await expect(page).toHaveTitle('Modern LaTex');
  await expect(button(page, 'File menu')).toBeVisible();
  await expect(button(page, 'Split')).toHaveAttribute('aria-pressed', 'true');
  await expect(source(page)).toHaveValue(/Rich Text and Math Demo/);
  await expect(editor(page)).toBeVisible();
  await source(page).fill(SEEDED);
  await expectDocumentIntact(page);
  await expectLeftShare(page, 50);
  await page.screenshot({ path: testInfo.outputPath('before.png'), fullPage: true });
});
test.afterEach(async ({ page }, testInfo) => {
  await page.screenshot({ path: testInfo.outputPath('after.png'), fullPage: true });
  await writeFile(testInfo.outputPath('source.tex'), await source(page).inputValue().catch(() => ''));
  const body = Buffer.from(JSON.stringify(blockedByPage.get(page) || [], null, 2));
  await testInfo.attach('blocked-requests', { body, contentType: 'application/json' });
  await writeFile(testInfo.outputPath('blocked-requests.json'), body);
});

test('dragging the divider resizes both panes live, stops on release and keeps the document', async ({ page }, testInfo) => {
  const start = await layout(page);
  const handle = await dividerCenter(page);
  const target30 = start.containerLeft + start.containerWidth * 0.3;

  await page.mouse.move(handle.x, handle.y);
  await page.mouse.down();
  await page.mouse.move((handle.x + target30) / 2, handle.y, { steps: 5 });
  const midway = await layout(page);
  expect(midway.leftWidth).toBeLessThan(start.leftWidth - 50);
  expect(midway.leftWidth).toBeGreaterThan(start.containerWidth * 0.3);
  await page.mouse.move(target30, handle.y + 40, { steps: 8 });
  await page.screenshot({ path: testInfo.outputPath('dragging.png'), fullPage: true });
  await page.mouse.up();

  await expectLeftShare(page, 30);
  const dropped = await layout(page);
  expect(dropped.dividerWidth).toBe(12);
  expect(dropped.rightWidth).toBeCloseTo(dropped.containerWidth - dropped.leftWidth - dropped.dividerWidth, 1);
  expect(dropped.rightOverflow).toBeCloseTo(0, 1);
  expect(dropped.rightWidth).toBeGreaterThan(start.rightWidth + 100);
  expect(Math.abs(dropped.dividerLeft + 6 - target30)).toBeLessThanOrEqual(12);
  await expectDocumentIntact(page);
  await page.screenshot({ path: testInfo.outputPath('dropped-30.png'), fullPage: true });

  // With the button released, moving across the divider must not keep resizing.
  const after = await dividerCenter(page);
  await page.mouse.move(after.x, after.y);
  await page.mouse.move(start.containerLeft + start.containerWidth * 0.7, after.y, { steps: 6 });
  await expectLeftShare(page, 30);

  await source(page).click();
  await page.keyboard.press('ControlOrMeta+End');
  await page.keyboard.press('ArrowUp');
  await page.keyboard.press('End');
  await page.keyboard.type(' Typed after drag.');
  await expect(source(page)).toHaveValue(SEEDED.replace('here.', 'here. Typed after drag.'));
  await expect(editor(page)).toContainText('Typed after drag.');
  await expectLeftShare(page, 30);

  await button(page, 'Source').click();
  await expect(divider(page)).toHaveCount(0);
  await button(page, 'Split').click();
  await expectLeftShare(page, 30);

  await page.reload();
  await expect(divider(page)).toBeVisible();
  await expectLeftShare(page, 30);
  await page.screenshot({ path: testInfo.outputPath('reloaded.png'), fullPage: true });
});

test('dragging past either edge clamps the panes to 15% and 85% without losing content', async ({ page }, testInfo) => {
  const start = await layout(page);
  let handle = await dividerCenter(page);
  await page.mouse.move(handle.x, handle.y);
  await page.mouse.down();
  await page.mouse.move(start.containerLeft + 2, handle.y, { steps: 10 });
  await page.mouse.up();
  await expectLeftShare(page, 15);
  await expect(source(page)).toBeVisible();
  await expectDocumentIntact(page);
  await page.screenshot({ path: testInfo.outputPath('clamped-left.png'), fullPage: true });

  handle = await dividerCenter(page);
  await page.mouse.move(handle.x, handle.y);
  await page.mouse.down();
  await page.mouse.move(start.containerLeft + start.containerWidth - 2, handle.y, { steps: 12 });
  await page.mouse.up();
  await expectLeftShare(page, 85);
  await expect(editor(page)).toBeVisible();
  await expectDocumentIntact(page);
  await page.screenshot({ path: testInfo.outputPath('clamped-right.png'), fullPage: true });
  await writeFile(testInfo.outputPath('geometry.json'), JSON.stringify({ start, clampedRight: await layout(page) }, null, 2));
});

test('a non-primary button press on the divider does not resize', async ({ page }) => {
  const start = await layout(page);
  const handle = await dividerCenter(page);
  await page.mouse.move(handle.x, handle.y);
  await page.mouse.down({ button: 'right' });
  await page.mouse.move(start.containerLeft + start.containerWidth * 0.25, handle.y, { steps: 6 });
  await page.mouse.up({ button: 'right' });
  await page.keyboard.press('Escape');
  await expectLeftShare(page, 50);
  await expectDocumentIntact(page);
});
