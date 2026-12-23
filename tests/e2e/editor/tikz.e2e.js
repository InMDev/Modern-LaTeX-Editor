import { expect, test } from '@playwright/test';
import { readFile, writeFile } from 'node:fs/promises';
import { pathToFileURL } from 'node:url';
import { blockExternalRequests } from '../../support/documentJourney';
import { doc, editor, rebuildVisual, source } from '../../support/wysiwygInsert';
import { inspectPdf } from '../../support/pdf';

const t = String.raw;
const drawing = t`\begin{tikzpicture}
% spacing  and  this comment survive
\node[draw,circle] (a) at (0,0) {Alpha};
\node[draw] (b) at (3,1) {Beta};
\draw[->] (a) -- (b);
\draw (-1,-2) rectangle (1.25,-.75);
\end{tikzpicture}`;
const pageBody = t`First  neighbor.

\begin{multicols}{2}
Left
\columnbreak
${drawing}
\end{multicols}

Last  neighbor.`;
const initial = doc(pageBody) + '\n% trailer';
const dialog = page => page.getByRole('dialog', { name: 'Edit TikZ diagram' });
const open = page => editor(page).getByRole('button', { name: 'Edit TikZ diagram' });
const canvas = page => dialog(page).getByRole('group', { name: 'Diagram canvas' });

test.use({ viewport: { width: 1840, height: 920 } });
test.beforeEach(async ({ page, context, baseURL }) => {
  await blockExternalRequests(page, context, baseURL);
  await page.goto(new URL('?mode=document', baseURL).href);
  await source(page).fill(initial);
});

async function screenPoint(page, x, y) {
  const svg = canvas(page).locator('svg');
  // Independent CSS-pixel projection from the rendered viewport, including preserveAspectRatio letterboxing.
  return svg.evaluate((el, [x, y]) => {
    const box = el.getBoundingClientRect();
    const v = el.viewBox.baseVal;
    const scale = Math.min(box.width / v.width, box.height / v.height);
    return {
      x: box.x + (box.width - v.width * scale) / 2 + (x - v.x) * scale,
      y: box.y + (box.height - v.height * scale) / 2 + (-y - v.y) * scale,
    };
  }, [x, y]);
}

async function drag(page, a, b) {
  const start = await screenPoint(page, ...a);
  const finish = await screenPoint(page, ...b);
  await page.mouse.move(start.x, start.y);
  await page.mouse.down();
  await page.mouse.move(finish.x, finish.y, { steps: 5 });
}

test('TikZ mouse gestures in a zoomed column update source live, undo as one edit, and switch to the exact code', async ({ page }, info) => {
  await page.getByRole('tab', { name: 'View', exact: true }).click();
  await page.getByRole('tabpanel', { name: 'View' }).getByRole('button', { name: 'Zoom In' }).click();
  const image = editor(page).getByRole('img', { name: /TikZ diagram: Node a Alpha/ });
  await expect(image).toBeVisible();
  expect(await image.evaluate(el => el.naturalWidth)).toBeGreaterThan(30);
  await open(page).press('Enter');
  await expect(dialog(page)).toBeVisible();
  await drag(page, [0, 0], [0.75, 0.5]);
  const moved = await source(page).inputValue();
  const xy = moved.match(/\(a\) at \(([-.\d]+),([-.\d]+)\)/);
  expect(+xy[1]).toBeCloseTo(.75, 1);
  expect(+xy[2]).toBeCloseTo(.5, 1);
  expect(moved).toBe(initial.replace('(a) at (0,0)', '(a) at (' + xy[1] + ',' + xy[2] + ')'));
  await page.mouse.up();
  await canvas(page).press('ControlOrMeta+z');
  await expect(source(page)).toHaveValue(initial);
  await canvas(page).press('ControlOrMeta+Shift+z');
  await expect(source(page)).toHaveValue(moved);

  await dialog(page).getByRole('combobox', { name: 'Element', exact: true }).selectOption('3');
  await drag(page, [1.25, -.75], [1.75, -.3]);
  await page.mouse.up();
  const resized = await source(page).inputValue();
  const endpoint = resized.match(/rectangle \(([-.\d]+),([-.\d]+)\)/);
  expect(+endpoint[1]).toBeCloseTo(1.75, 1);
  expect(+endpoint[2]).toBeCloseTo(-.3, 1);
  await page.screenshot({ path: info.outputPath('tikz-resize.png') });
  await dialog(page).getByRole('button', { name: 'Edit code' }).click();
  await expect(source(page)).toBeFocused();
  expect(await source(page).evaluate(el => el.value.slice(el.selectionStart, el.selectionEnd)))
    .toBe(resized.slice(resized.indexOf('\\begin{tikzpicture}'), resized.indexOf('\\end{tikzpicture}') + '\\end{tikzpicture}'.length));
  await source(page).fill(resized.replace('Beta', 'Edited'));
  await expect(image).toHaveAttribute('alt', /Node b Edited/);
});

test('TikZ keyboard add, move, resize and remove preserve identical neighboring pictures and named references', async ({ page }) => {
  const duplicate = doc(drawing + '\n\n' + drawing);
  await source(page).fill(duplicate);
  await open(page).nth(1).click();
  await dialog(page).getByRole('textbox', { name: 'Node label' }).fill('Changed');
  await expect(source(page)).toHaveValue(duplicate.slice(0, duplicate.lastIndexOf(drawing)) + drawing.replace('Alpha', 'Changed') + '\n\\end{document}');
  const add = dialog(page).getByRole('combobox', { name: 'Add', exact: true });
  await add.selectOption('ellipse');
  await dialog(page).getByRole('button', { name: 'Add element' }).click();
  await canvas(page).press('ArrowRight');
  await canvas(page).press('Shift+ArrowUp');
  await expect(source(page)).toHaveValue(/\\draw \(0\.1,0\) ellipse \(1cm and 0\.6cm\)/);
  expect((await source(page).inputValue()).startsWith(duplicate.slice(0, duplicate.lastIndexOf(drawing)))).toBe(true);
  await canvas(page).press('Delete');
  await add.selectOption('edge');
  await dialog(page).getByRole('combobox', { name: 'From', exact: true }).selectOption('b');
  await dialog(page).getByRole('combobox', { name: 'To', exact: true }).selectOption('a');
  await dialog(page).getByRole('button', { name: 'Add element' }).click();
  await expect(source(page)).toHaveValue(/\\draw\[->\] \(b\) -- \(a\);/);
  await dialog(page).getByRole('combobox', { name: 'Element', exact: true }).selectOption('0');
  await dialog(page).getByRole('button', { name: 'Remove element' }).click();
  expect((await source(page).inputValue()).match(/Alpha/g)).toHaveLength(1);
  expect((await source(page).inputValue()).match(/\\draw\[->\]/g)).toHaveLength(1);
  await dialog(page).getByRole('button', { name: 'Done' }).click();
  await rebuildVisual(page);
  await expect(open(page)).toHaveCount(2);
  await expect(editor(page).getByRole('img').nth(1)).toHaveAttribute('alt', 'TikZ diagram: Node b Beta, Rectangle');
});

async function download(page, item, path) {
  await page.getByRole('button', { name: 'File menu' }).click();
  const pending = page.waitForEvent('download');
  await page.getByRole('menuitem', { name: item }).click();
  await (await pending).saveAs(path);
}

test('TikZ PDF contains native rectangle geometry and offline HTML includes the picture and raw fallback', async ({ page, browser }, info) => {
  test.setTimeout(150000);
  const complex = t`\begin{tikzpicture}
% keep authored curve
\draw (0,0) parabola (1,1);
\end{tikzpicture}`;
  const original = initial.replace('Last  neighbor.', complex + '\n\nLast  neighbor.');
  await source(page).fill(original);
  await open(page).click();
  await dialog(page).getByRole('combobox', { name: 'Element', exact: true }).selectOption('3');
  await canvas(page).press('Shift+ArrowRight');
  await canvas(page).press('Shift+ArrowUp');
  await dialog(page).getByRole('button', { name: 'Done' }).click();
  const full = original.replace('rectangle (1.25,-.75)', 'rectangle (1.35,-0.65)');
  await expect(source(page)).toHaveValue(full);
  await editor(page).getByRole('button', { name: 'Edit TikZ code' }).click();
  expect(await source(page).evaluate(el => el.value.slice(el.selectionStart, el.selectionEnd))).toBe(complex);
  const pdf = info.outputPath('diagram.pdf');
  await download(page, /^Export PDF/, pdf);
  const bytes = await readFile(pdf);
  const inspected = inspectPdf(bytes);
  expect(inspected.hasPage).toBe(true);
  expect(inspected.text).toContain('Alpha');
  // PGF emits a closed four-corner path in PDF points (72 per inch).
  const pattern = /([-\d.]+) ([-\d.]+) m\s+([-\d.]+) ([-\d.]+) l\s+([-\d.]+) ([-\d.]+) l\s+([-\d.]+) ([-\d.]+) l\s+h\b/g;
  const rectangles = Array.from(inspected.text.matchAll(pattern), m => m.slice(1).map(Number));
  await writeFile(info.outputPath('native-rectangles.json'), JSON.stringify(rectangles));
  const corners = [-1, -2, -1, -.65, 1.35, -.65, 1.35, -2].map(cm => cm * 72 / 2.54);
  expect(rectangles.some(path => path.every((v, i) => Math.abs(v - corners[i]) < 0.02))).toBe(true);
  await expect(source(page)).toHaveValue(full);
  const html = info.outputPath('diagram.html');
  await download(page, 'Export accessible HTML', html);
  const offline = await browser.newContext({ offline: true });
  try {
    const reader = await offline.newPage();
    await reader.goto(pathToFileURL(html).href);
    const img = reader.getByRole('img', { name: /Edge from a to b/ });
    await expect(img).toBeVisible();
    expect(await img.evaluate(el => el.naturalWidth)).toBeGreaterThan(30);
    await expect(reader.locator('code')).toHaveText(complex);
    await expect(reader.locator('input')).toHaveCount(0);
  } finally { await offline.close(); }
});
