import { test, expect } from '@playwright/test';
import { blockExternalRequests } from '../../support/documentJourney';

const header = page => page.getByRole('banner');
const sidebar = page => page.getByRole('complementary', { name: 'Project sidebar' });
const tree = page => page.getByRole('navigation', { name: 'Project files' });
const item = (page, name) => tree(page).getByRole('button', { name, exact: true });
const button = (page, name) => page.getByRole('button', { name, exact: true });
const main = '\\documentclass{article}\n\\begin{document}\nHello.\n\\end{document}\n';

async function open(page, context, baseURL, query = '') {
  await blockExternalRequests(page, context, baseURL, new URL(baseURL).pathname);
  await page.goto(new URL(query, baseURL).href);
  await expect(page.getByRole('textbox', { name: 'LaTeX source' })).toBeVisible();
}

// A folder and a name too long for the sidebar.
async function openProject(page, context, baseURL) {
  await open(page, context, baseURL);
  const file = (name, content) => ({ name, mimeType: 'text/plain', buffer: Buffer.from(content) });
  await page.getByLabel('Import project files').setInputFiles([file('main.tex', main), file('a-chapter-name-that-does-not-fit-in-the-sidebar.tex', 'Text.\n')]);
  await button(sidebar(page), 'New file').click();
  await page.keyboard.type('chapters/one');
  await page.keyboard.press('Enter');
  await expect(item(page, 'chapters/one.tex')).toHaveAttribute('aria-current', 'page');
}

// WCAG 2 contrast of every visible text and placeholder in `root` with the colors behind it.
function contrasts(root) {
  const parse = color => { const [r, g, b, a = 1] = color.match(/[\d.]+/g).map(Number); return { rgb: [r, g, b], a }; };
  const over = (top, below) => top.rgb.map((value, i) => value * top.a + below[i] * (1 - top.a));
  const luminance = rgb => rgb.map(value => value / 255).map(value => value <= 0.04045 ? value / 12.92 : ((value + 0.055) / 1.055) ** 2.4)
    .reduce((sum, value, i) => sum + value * [0.2126, 0.7152, 0.0722][i], 0);
  const measure = (element, color, text) => {
    const layers = [];
    for (let el = element; el; el = el.parentElement) layers.unshift(parse(getComputedStyle(el).backgroundColor));
    const back = layers.reduce((below, layer) => over(layer, below), [255, 255, 255]);
    const [dark, light] = [luminance(over(parse(color), back)), luminance(back)].sort((a, b) => a - b);
    return { text, ratio: Math.round((light + 0.05) / (dark + 0.05) * 100) / 100 };
  };
  const shown = element => element.checkVisibility({ visibilityProperty: true, opacityProperty: true }) && !element.closest(':disabled, [aria-disabled="true"]');
  const found = [];
  const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
  while (walker.nextNode()) {
    const { data, parentElement } = walker.currentNode;
    if (data.trim() && shown(parentElement)) found.push(measure(parentElement, getComputedStyle(parentElement).color, data.trim()));
  }
  for (const input of root.querySelectorAll('[placeholder]')) {
    if (shown(input) && !input.value) found.push(measure(input, getComputedStyle(input, '::placeholder').color, 'placeholder: ' + input.placeholder));
  }
  return found;
}

async function expectReadable(locator, minimum) {
  const found = await locator.evaluate(contrasts);
  expect(found.length).toBeGreaterThanOrEqual(minimum);
  expect(found.filter(({ ratio }) => ratio < 4.5)).toEqual([]);
}

for (const [width, height, touch] of [[1440, 900, false], [768, 1024, true], [390, 844, true]]) {
  test.describe(width + ' px', () => {
    test.use({ viewport: { width, height }, hasTouch: touch, isMobile: touch });

    test('the header, File menu and file tree have readable text, names and a visible focus in reading order', async ({ page, context, baseURL }) => {
      await openProject(page, context, baseURL);
      await expect(header(page).getByRole('heading', { level: 1, name: 'Untitled project' })).toBeVisible();
      await expect(item(page, 'chapters')).toHaveAttribute('aria-expanded', 'true');
      await expectReadable(header(page), 6);
      await expectReadable(tree(page), 4);
      expect(await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)).toBe(0);

      await button(page, 'Project files panel').focus();
      const stops = [];
      for (let i = 0; i < 40; i += 1) {
        const stop = await page.evaluate(() => {
          const el = document.activeElement;
          const { outlineStyle, outlineWidth } = getComputedStyle(el);
          const box = el.getBoundingClientRect();
          return {
            name: el.getAttribute('aria-label') || el.labels?.[0]?.firstChild.textContent || el.textContent.trim(),
            area: el.closest('header') ? 'header' : el.closest('aside') ? 'sidebar' : 'editor',
            visible: outlineStyle !== 'none' && parseFloat(outlineWidth) >= 1,
            inside: box.left >= 0 && box.right <= innerWidth && box.top >= 0 && box.bottom <= innerHeight,
          };
        });
        if (stop.area === 'editor') break;
        stops.push(stop);
        await page.keyboard.press('Tab');
      }
      expect(stops.filter(stop => !stop.name || !stop.visible || !stop.inside)).toEqual([]);
      const actions = path => [path, 'Rename ' + path, 'Delete ' + path];
      expect(stops.map(stop => stop.name)).toEqual([
        'Project files panel', 'Rename project', 'File menu', 'Source', 'Split', 'Visual', 'Find and outline', 'Preview PDF',
        'New file', 'Import files', 'Search project',
        'chapters', 'New file in chapters', 'Rename chapters', 'Delete chapters',
        ...['chapters/one.tex', 'a-chapter-name-that-does-not-fit-in-the-sidebar.tex', 'main.tex'].flatMap(actions),
        'Root TeX file',
      ]);
    });

    test('the File menu works by keyboard and stays inside the window', async ({ page, context, baseURL }) => {
      await openProject(page, context, baseURL);
      const trigger = button(page, 'File menu');
      const menu = page.getByRole('menu', { name: 'File menu' });
      const items = menu.getByRole('menuitem');
      await trigger.focus();
      await page.keyboard.press('Enter');
      await expect(trigger).toHaveAttribute('aria-expanded', 'true');
      await expect(items.first()).toBeFocused();
      await expect(items).toHaveCount(7);
      await expectReadable(menu, 7);
      const box = await menu.boundingBox();
      expect(box.x).toBeGreaterThanOrEqual(0);
      expect(box.x + box.width).toBeLessThanOrEqual(width);
      expect(box.y + box.height).toBeLessThanOrEqual(height);
      await page.keyboard.press('ArrowUp');
      await expect(items.last()).toBeFocused();
      await page.keyboard.press('ArrowDown');
      await expect(items.first()).toBeFocused();
      await page.keyboard.press('End');
      await expect(items.last()).toBeFocused();
      await page.keyboard.press('Home');
      await expect(items.first()).toBeFocused();
      await page.keyboard.press('Escape');
      await expect(menu).toHaveCount(0);
      await expect(trigger).toBeFocused();
      await expect(trigger).toHaveAttribute('aria-expanded', 'false');
      await page.keyboard.press('ArrowUp');
      await expect(items.last()).toBeFocused();
      await page.keyboard.press('Home');
      await page.keyboard.press('Space');
      await expect(page.getByLabel('New file name')).toBeFocused();
    });

    if (touch) {
      test('a touch screen shows the row buttons without hover and works by tapping', async ({ page, context, baseURL }) => {
        await openProject(page, context, baseURL);
        for (const name of ['New file in chapters', 'Rename chapters', 'Delete chapters', 'Rename main.tex', 'Delete main.tex']) {
          const box = await item(page, name).boundingBox();
          expect(Math.min(box.width, box.height), name).toBeGreaterThanOrEqual(24);
        }
        await item(page, 'Rename main.tex').tap();
        await expect(page.getByLabel('New name for main.tex')).toBeFocused();
        await page.keyboard.type('paper');
        await page.keyboard.press('Enter');
        await expect(item(page, 'paper.tex')).toBeVisible();
        page.once('dialog', dialog => dialog.accept());
        await item(page, 'Delete chapters/one.tex').tap();
        await expect(item(page, 'chapters/one.tex')).toHaveCount(0);
        await button(page, 'File menu').tap();
        await page.getByRole('menuitem', { name: /^New file/ }).tap();
        await expect(page.getByLabel('New file name')).toBeFocused();
      });
    }

    test('the single-document header has names, readable text and room for its buttons', async ({ page, context, baseURL }) => {
      await open(page, context, baseURL, '?mode=document');
      await expect(header(page).getByRole('heading', { level: 1, name: 'Untitled' })).toBeVisible();
      await expectReadable(header(page), 5);
      const boxes = await header(page).getByRole('button').evaluateAll(all => all.filter(el => el.checkVisibility()).map(el => {
        const { left, right, top, bottom } = el.getBoundingClientRect();
        return { name: el.getAttribute('aria-label') || el.textContent.trim(), left, right, top, bottom };
      }));
      expect(boxes.length).toBeGreaterThanOrEqual(6);
      expect(boxes.filter(box => !box.name || box.left < 0 || box.right > width)).toEqual([]);
      const overlaps = boxes.flatMap((a, i) => boxes.slice(i + 1).filter(b => Math.min(a.right, b.right) - Math.max(a.left, b.left) > 1 &&
        Math.min(a.bottom, b.bottom) - Math.max(a.top, b.top) > 1).map(b => a.name + ' and ' + b.name));
      expect(overlaps).toEqual([]);
    });
  });
}

test('the whole sidebar has readable text, also while a name is wrong', async ({ page, context, baseURL }) => {
  await openProject(page, context, baseURL);
  await item(page, 'main.tex').focus();
  await page.keyboard.press('F2');
  await page.keyboard.type('a:b');
  await page.keyboard.press('Enter');
  const field = page.getByLabel('New name for main.tex');
  await expect(field).toHaveAttribute('aria-invalid', 'true');
  await expect(field).toHaveAccessibleDescription(/cannot be used as a file name/);
  await expectReadable(sidebar(page), 6);
});

test('the focus stays in the sidebar after a delete', async ({ page, context, baseURL }) => {
  await openProject(page, context, baseURL);
  await item(page, 'chapters/one.tex').focus();
  page.once('dialog', dialog => dialog.accept());
  await page.keyboard.press('Delete');
  await expect(item(page, 'chapters/one.tex')).toHaveCount(0);
  await expect(sidebar(page).locator(':focus')).toHaveCount(1);
});

test('the focus stays in the sidebar when a new file is cancelled', async ({ page, context, baseURL }) => {
  await openProject(page, context, baseURL);
  await button(sidebar(page), 'New file').focus();
  await page.keyboard.press('Enter');
  await expect(page.getByLabel('New file name')).toBeFocused();
  await page.keyboard.press('Escape');
  await expect(page.getByLabel('New file name')).toHaveCount(0);
  await expect(sidebar(page).locator(':focus')).toHaveCount(1);
});
