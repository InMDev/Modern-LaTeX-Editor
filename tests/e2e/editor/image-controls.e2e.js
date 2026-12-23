import { test, expect } from '@playwright/test';
import { writeFile } from 'node:fs/promises';
import { blockExternalRequests } from '../../support/documentJourney.js';

const doc = (body) => `\\documentclass{article}\n\\usepackage{graphicx}\n\\begin{document}\n${body}\n\\end{document}`;
const editor = (page) => page.locator('.latex-render-visual-editor');
const source = (page) => page.getByRole('textbox', { name: 'LaTeX source' });
const button = (page, name) => page.getByRole('button', { name, exact: true });
const image = (page) => editor(page).locator('img');
const resizeHandles = (page) => page.getByTitle('Resize', { exact: true });
const rotateHandle = (page) => page.getByTitle('Rotate', { exact: true });
const mod = process.platform === 'darwin' ? 'Meta' : 'Control';

const blockedRequests = new WeakMap();
test.beforeEach(async ({ page, context, baseURL }, testInfo) => {
  blockedRequests.set(page, await blockExternalRequests(page, context, baseURL));
  await page.goto(new URL('?mode=document', baseURL).href);
  await expect(page).toHaveTitle('Modern LaTex');
  await expect(button(page, 'File menu')).toBeVisible();
  await expect(button(page, 'Split')).toBeVisible();
  await expect(source(page)).toHaveValue(/Rich Text and Math Demo/);
  await expect(editor(page)).toBeVisible();
});
test.afterEach(async ({ page }, testInfo) => {
  await page.screenshot({ path: testInfo.outputPath('after.png'), fullPage: true });
  const body = Buffer.from(JSON.stringify(blockedRequests.get(page) || [], null, 2));
  await testInfo.attach('blocked-requests', { body, contentType: 'application/json' });
  await writeFile(testInfo.outputPath('blocked-requests.json'), body);
});

async function seedImage(page, options) {
  const dataUrl = await page.evaluate(() => {
    const canvas = document.createElement('canvas');
    canvas.width = 400;
    canvas.height = 100;
    const ctx = canvas.getContext('2d');
    ctx.fillStyle = '#0a6';
    ctx.fillRect(0, 0, 400, 100);
    return canvas.toDataURL('image/png');
  });
  await source(page).fill(doc(`Before image\n\n\\includegraphics[${options}]{${dataUrl}}\n\nAfter image`));
  await expect.poll(() => image(page).evaluate((img) => img.complete && img.naturalWidth)).toBe(400);
}

const box = async (locator) => {
  const b = await locator.boundingBox();
  return { ...b, cx: b.x + b.width / 2, cy: b.y + b.height / 2 };
};

const contentWidth = (page) => image(page).evaluate((img) => {
  const parent = img.parentElement;
  const cs = getComputedStyle(parent);
  return parent.clientWidth - parseFloat(cs.paddingLeft) - parseFloat(cs.paddingRight);
});

const savedOptions = async (page) => (await source(page).inputValue()).match(/\\includegraphics\[([^\]]*)\]\{data:image\/png/)?.[1];

async function selectImage(page) {
  await image(page).click();
  await expect(rotateHandle(page)).toBeVisible();
}

async function drag(page, from, to) {
  await page.mouse.move(from.x, from.y);
  await page.mouse.down();
  await page.mouse.move(to.x, to.y, { steps: 8 });
  await page.mouse.up();
}

test('selecting an image shows its controls and Done closes them without changing the document', async ({ page }, testInfo) => {
  await seedImage(page, 'width=0.5\\linewidth');
  const before = await source(page).inputValue();
  await expect(rotateHandle(page)).toHaveCount(0);
  await selectImage(page);
  await expect(resizeHandles(page)).toHaveCount(4);
  await expect(button(page, 'Reset')).toBeVisible();
  await expect(button(page, 'Done')).toBeVisible();
  const img = await box(image(page));
  const rotate = await box(rotateHandle(page));
  expect(Math.abs(rotate.cx - img.cx)).toBeLessThan(2);
  expect(rotate.cy).toBeLessThan(img.y);
  await page.screenshot({ path: testInfo.outputPath('controls-open.png') });
  await button(page, 'Done').click();
  await expect(rotateHandle(page)).toHaveCount(0);
  await expect(resizeHandles(page)).toHaveCount(0);
  await expect(source(page)).toHaveValue(before);
});

test('clicking text outside the image closes its controls', async ({ page }) => {
  await seedImage(page, 'width=0.5\\linewidth');
  await selectImage(page);
  await editor(page).getByText('After image').click();
  await expect(rotateHandle(page)).toHaveCount(0);
});

const savedWidth = async (page) => {
  const opts = (await savedOptions(page)) || '';
  if (/width=\\linewidth/.test(opts)) return 1;
  return Number(opts.match(/width=([\d.]+)\\linewidth/)?.[1]);
};

async function resizeBy(page, handle, dx) {
  const start = await box(image(page));
  const index = ['nw', 'ne', 'sw', 'se'].indexOf(handle);
  const h = await box(resizeHandles(page).nth(index));
  const corner = { x: handle.includes('w') ? start.x : start.x + start.width, y: handle.includes('n') ? start.y : start.y + start.height };
  expect(Math.abs(h.cx - corner.x)).toBeLessThan(3);
  expect(Math.abs(h.cy - corner.y)).toBeLessThan(3);
  await drag(page, { x: h.cx, y: h.cy }, { x: h.cx + dx, y: h.cy + 7 });
  return start;
}

for (const [handle, dx] of [['se', -120], ['ne', -60], ['sw', 80], ['nw', -100]]) {
  test(`dragging the ${handle} resize handle ${dx}px resizes the image to the pointer and saves that width`, async ({ page }, testInfo) => {
    await seedImage(page, 'width=0.5\\linewidth');
    await selectImage(page);
    const start = await resizeBy(page, handle, dx);
    const expected = start.width + (handle.includes('w') ? -dx : dx);
    const end = await box(image(page));
    expect(Math.abs(end.width - expected)).toBeLessThan(2);
    await page.screenshot({ path: testInfo.outputPath('resized.png') });
    const frac = expected / await contentWidth(page);
    await expect.poll(() => savedWidth(page)).toBeCloseTo(frac, 2);
    expect(Number(await image(page).getAttribute('data-texure-img-width'))).toBe(await savedWidth(page));
    const overlay = await box(rotateHandle(page));
    expect(Math.abs(overlay.cx - end.cx)).toBeLessThan(2);
  });
}

test('resizing while the page is zoomed out follows the pointer and saves the unzoomed column fraction', async ({ page }) => {
  await seedImage(page, 'width=0.5\\linewidth');
  const zoomOut = page.getByRole('button', { name: 'Zoom Out' }).filter({ visible: true }).first();
  for (let i = 0; i < 3; i += 1) await zoomOut.click();
  await expect(page.getByRole('button', { name: 'Reset Zoom' }).filter({ visible: true }).first()).toContainText('70%');
  await expect(editor(page)).toHaveCSS('transform', /^matrix\(0\.7, 0, 0, 0\.7,/);
  await selectImage(page);
  const start = await resizeBy(page, 'se', -80);
  const zoom = 0.7;
  const expected = start.width - 80;
  expect(Math.abs((await box(image(page))).width - expected)).toBeLessThan(2);
  await expect.poll(() => savedWidth(page)).toBeCloseTo((expected / zoom) / await contentWidth(page), 2);
});

test('resizing a quarter-turned image scales its on-screen box and keeps the angle', async ({ page }) => {
  await seedImage(page, 'width=0.5\\linewidth,angle=90');
  await selectImage(page);
  const start = await resizeBy(page, 'se', 39);
  expect(start.width).toBeLessThan(start.height);
  const end = await box(image(page));
  expect(Math.abs(end.width - (start.width + 39))).toBeLessThan(2);
  expect(Math.abs(end.height - start.height * ((start.width + 39) / start.width))).toBeLessThan(3);
  await expect.poll(() => savedOptions(page)).toMatch(/angle=90/);
  await expect.poll(() => savedWidth(page)).toBeCloseTo(0.5 * ((start.width + 39) / start.width), 2);
});

test('dragging past the column caps the saved width at the line width', async ({ page }) => {
  await seedImage(page, 'width=0.8\\linewidth');
  await selectImage(page);
  await resizeBy(page, 'se', 400);
  await expect.poll(() => savedOptions(page)).toBe('width=\\linewidth');
  expect(Math.abs((await box(image(page))).width - await contentWidth(page))).toBeLessThan(2);
});

test('a wider-than-column width loaded from source is kept, while the page shows it at column width', async ({ page }) => {
  await seedImage(page, 'width=1.5\\linewidth');
  expect(Math.abs((await box(image(page))).width - await contentWidth(page))).toBeLessThan(2);
  await selectImage(page);
  await button(page, 'Done').click();
  await editor(page).getByText('After image').click();
  await page.keyboard.press('End');
  await page.keyboard.type(' more');
  await expect(source(page)).toHaveValue(/After image more/);
  expect(await savedOptions(page)).toBe('width=1.5\\linewidth');
});

for (const width of ['1.5', '0.05']) {
  test(`clicking, vertically dragging or returning a resize handle to its start keeps width=${width}`, async ({ page }) => {
    await seedImage(page, `width=${width}\\linewidth`);
    const before = await source(page).inputValue();
    await selectImage(page);
    const h = await box(resizeHandles(page).nth(3));
    await page.mouse.click(h.cx, h.cy);
    await drag(page, { x: h.cx, y: h.cy }, { x: h.cx, y: h.cy + 40 });
    await page.mouse.move(h.cx, h.cy);
    await page.mouse.down();
    await page.mouse.move(h.cx - 20, h.cy, { steps: 4 });
    await page.mouse.move(h.cx, h.cy, { steps: 4 });
    await page.mouse.up();
    await expect(image(page)).toHaveAttribute('data-texure-img-width', width);
    expect(await source(page).inputValue()).toBe(before);
    await button(page, 'Done').click();
    await editor(page).getByText('After image').click();
    await page.keyboard.press('End');
    await page.keyboard.type(' more');
    await expect(source(page)).toHaveValue(/After image more/);
    expect(await savedOptions(page)).toBe(`width=${width}\\linewidth`);
  });
}

test('dragging the rotate handle a quarter turn rotates the image and saves the angle', async ({ page }, testInfo) => {
  await seedImage(page, 'width=0.5\\linewidth');
  await selectImage(page);
  const img = await box(image(page));
  const h = await box(rotateHandle(page));
  await drag(page, { x: h.cx, y: h.cy }, { x: img.cx + 150, y: img.cy });
  await expect.poll(async () => Number((await savedOptions(page))?.match(/angle=(-?[\d.]+)/)?.[1])).toBeCloseTo(90, 0);
  const transform = await image(page).evaluate((el) => el.style.transform);
  expect(Number(transform.match(/rotate\((-?[\d.]+)deg\)/)?.[1])).toBeCloseTo(90, 0);
  const rotated = await box(image(page));
  expect(Math.abs(rotated.width - img.height)).toBeLessThan(3);
  expect(Math.abs(rotated.height - img.width)).toBeLessThan(3);
  await page.screenshot({ path: testInfo.outputPath('rotated.png') });
});

test('Reset restores full width and no rotation, and Undo brings the previous transform back', async ({ page }, testInfo) => {
  await seedImage(page, 'width=0.4\\linewidth,angle=30');
  await expect(image(page)).toHaveCSS('transform', /matrix/);
  await selectImage(page);
  await button(page, 'Reset').click();
  await expect.poll(() => savedOptions(page)).toBe('width=\\linewidth');
  await expect.poll(() => image(page).evaluate((el) => [el.style.width, el.style.transform])).toEqual(['100%', '']);
  const content = await contentWidth(page);
  expect(Math.abs((await box(image(page))).width - content)).toBeLessThan(3);
  await page.screenshot({ path: testInfo.outputPath('reset.png') });
  await page.keyboard.press(`${mod}+z`);
  await expect.poll(() => savedOptions(page)).toBe('width=0.4\\linewidth,angle=30');
  await expect.poll(() => image(page).evaluate((el) => [el.style.width, el.style.transform])).toEqual(['40%', 'rotate(30deg)']);
});

test('a resized and rotated image keeps its saved width and angle after the visual page is rebuilt from source', async ({ page }) => {
  await seedImage(page, 'width=0.5\\linewidth');
  await selectImage(page);
  await resizeBy(page, 'se', -100);
  await expect.poll(() => savedWidth(page)).toBeLessThan(0.45);
  const img = await box(image(page));
  const h = await box(rotateHandle(page));
  await drag(page, { x: h.cx, y: h.cy }, { x: img.cx + 150, y: img.cy });
  await expect.poll(async () => /angle=/.test((await savedOptions(page)) || '')).toBe(true);
  await button(page, 'Done').click();
  const saved = await source(page).inputValue();
  const width = await savedWidth(page);
  const angle = Number((await savedOptions(page)).match(/angle=(-?[\d.]+)/)[1]);
  expect(angle).toBeCloseTo(90, 0);
  await source(page).fill(saved.replace('After image', 'After image edited'));
  await expect(editor(page)).toContainText('After image edited');
  expect(await savedOptions(page)).toBe(`width=${width}\\linewidth,angle=${angle}`);
  await expect.poll(() => image(page).evaluate((el) => parseFloat(el.style.width))).toBeCloseTo(width * 100, 5);
  await expect.poll(() => image(page).evaluate((el) => el.style.transform)).toBe(`rotate(${angle}deg)`);
});
