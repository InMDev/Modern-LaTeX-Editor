import { test, expect } from '@playwright/test';
import { readFile, writeFile } from 'node:fs/promises';
import { pathToFileURL } from 'node:url';
import { blockExternalRequests } from '../../support/documentJourney.js';
import { caretAfter, doc, editor, rebuildVisual, source } from '../../support/wysiwygInsert.js';
import { pdfLines } from '../../support/pdf.js';

const columns = (n, body) => `\\begin{multicols}{${n}}\n${body}\n\\end{multicols}`;
const labels = ['Alpha', 'Bravo', 'Charlie'];
const body = ['Above', columns(3, labels.map(label => label + '\n\nDetail').join('\n\\columnbreak\n')), 'Below'].join('\n\n');

async function download(page, item, path) {
  await page.getByRole('button', { name: 'File menu' }).click();
  const file = page.waitForEvent('download');
  await page.getByRole('menuitem', { name: item }).click();
  await (await file).saveAs(path);
}

async function positions(scope) {
  return scope.locator('p').evaluateAll(nodes => nodes.map(p => {
    const range = document.createRange();
    range.selectNodeContents(p);
    const { x, y } = range.getBoundingClientRect();
    return { x, y, text: p.textContent };
  }));
}

function expectColumns(lines, tolerance) {
  const markers = labels.map(label => lines.find(line => line.text === label));
  expect(markers.every(Boolean), JSON.stringify(lines)).toBe(true);
  expect(markers[1].x - markers[0].x).toBeGreaterThan(60);
  expect(markers[2].x - markers[1].x).toBeGreaterThan(60);
  expect(Math.abs((markers[2].x - markers[1].x) - (markers[1].x - markers[0].x))).toBeLessThan(tolerance);
  expect(Math.max(...markers.map(m => m.y)) - Math.min(...markers.map(m => m.y))).toBeLessThan(tolerance);
}

test.use({ viewport: { width: 1920, height: 900 } });

test('multicols edits rebuild with scoped columns and native PDF positions', async ({ page, context, baseURL }, testInfo) => {
  test.setTimeout(150000);
  await blockExternalRequests(page, context, baseURL);
  await page.goto(new URL('?mode=document', baseURL).href);
  await source(page).fill(doc(body));
  const section = editor(page).locator('.texure-columns');
  await expect(section).toHaveCSS('column-count', '3');
  const visual = await positions(section);
  await writeFile(testInfo.outputPath('visual-positions.json'), JSON.stringify(visual));
  expectColumns(visual, 25); // paragraphs can carry a 1.5em first-line indent
  await caretAfter(page, 'Bravo');
  await page.keyboard.type('X');
  await expect(source(page)).toHaveValue(/BravoX/);
  await page.keyboard.press('Backspace');
  await rebuildVisual(page);
  await expect(section.locator('p')).toHaveText(labels.flatMap(label => [label, 'Detail']));
  expect(await source(page).inputValue()).toContain('\\usepackage{multicol}');
  await expect(editor(page).locator(':scope > p')).toHaveText(['Above', 'Below']);

  const pdf = testInfo.outputPath('columns.pdf');
  await download(page, /^Export PDF/, pdf);
  const lines = pdfLines(await readFile(pdf));
  await writeFile(testInfo.outputPath('pdf-positions.json'), JSON.stringify(lines));
  expectColumns(lines, 1);
  expect(lines.find(l => l.text === 'Above').y).toBeGreaterThan(lines.find(l => l.text === 'Alpha').y);
  expect(lines.find(l => l.text === 'Below').y).toBeLessThan(lines.find(l => l.text === 'Alpha').y);
});

test('multicols balances a whole body automatically in both the editor and the native PDF', async ({ page, context, baseURL }, testInfo) => {
  test.setTimeout(150000);
  await blockExternalRequests(page, context, baseURL);
  await page.goto(new URL('?mode=document', baseURL).href);
  const markers = Array.from({ length: 24 }, (_, i) => 'Row' + String.fromCharCode(65 + i));
  const body = markers.join('\n\n');
  const section = editor(page).locator('.texure-columns');
  await source(page).fill(doc(columns(3, body)));
  await expect(section).toHaveCSS('column-count', '3');
  await source(page).fill(doc(columns(2, body)));
  await expect(section).toHaveCSS('column-count', '2');
  const pdf = testInfo.outputPath('balanced.pdf');
  await download(page, /^Export PDF/, pdf);
  const results = {
    visual: await positions(section),
    pdf: pdfLines(await readFile(pdf)).filter(line => markers.includes(line.text)),
  };
  await writeFile(testInfo.outputPath('balanced-positions.json'), JSON.stringify(results));
  for (const lines of Object.values(results)) {
    expect(lines.map(line => line.text)).toEqual(markers);
    const left = lines.slice(0, 12);
    const right = lines.slice(12);
    expect(Math.max(...left.map(p => p.x)) + 80).toBeLessThan(Math.min(...right.map(p => p.x)));
    expect(Math.abs(left[0].y - right[0].y)).toBeLessThan(1);
    expect(Math.abs(left[11].y - right[11].y)).toBeLessThan(1);
  }
  await expect(source(page)).toHaveValue(doc(columns(2, body)));
});

test('multicols HTML export respects column breaks offline and reflows on narrow screens', async ({ page, context, browser, baseURL }, testInfo) => {
  await blockExternalRequests(page, context, baseURL);
  await page.goto(new URL('?mode=document', baseURL).href);
  await source(page).fill(doc(body));
  const html = testInfo.outputPath('columns.html');
  await download(page, 'Export accessible HTML', html);
  const offline = await browser.newContext({ offline: true, viewport: { width: 1200, height: 800 } });
  try {
    const reader = await offline.newPage();
    await reader.goto(pathToFileURL(html).href);
    const section = reader.locator('main .texure-columns');
    expectColumns(await positions(section), 1);
    await reader.setViewportSize({ width: 360, height: 640 });
    await expect(section).toHaveCSS('column-count', '1');
    const narrow = (await positions(section)).filter(p => labels.includes(p.text));
    expect(narrow.map(p => p.text)).toEqual(labels);
    expect(narrow.every((p, i) => p.x === narrow[0].x && (!i || p.y > narrow[i - 1].y))).toBe(true);
    expect(await reader.evaluate(() => document.documentElement.scrollWidth)).toBe(360);
  } finally {
    await offline.close();
  }
});

test('multicols contains wide equations and tables and preserves authored float source during edits', async ({ page, context, baseURL }) => {
  await blockExternalRequests(page, context, baseURL);
  await page.goto(new URL('?mode=document', baseURL).href);
  const table = '\\begin{tabular}{llllll}\n' + Array(6).fill('{LongColumnEntry}').join(' & ') + ' \\\\\n\\end{tabular}';
  const figure = '\\begin{figure*}[t]\n\\caption{Wide illustration}\n\\end{figure*}';
  const math = '\\[' + 'a+b+'.repeat(32) + 'c\\]';
  await source(page).fill(doc(columns(2, ['Lead', table, math, figure].join('\n\n')) + '\n\nTail'));
  const section = editor(page).locator('.texure-columns');
  for (const wide of [section.locator('table'), section.locator('.math-block')]) {
    await expect(wide).toHaveCSS('overflow-x', 'auto');
    const geometry = await wide.evaluate(el => ({
      box: el.clientWidth, content: el.scrollWidth, region: el.closest('.texure-columns').clientWidth,
    }));
    expect(geometry.box).toBeLessThan(geometry.region / 2);
    expect(geometry.content).toBeGreaterThan(geometry.box);
  }
  await expect(section.getByRole('textbox', { name: 'Custom LaTeX environment' })).toHaveValue(figure);
  await caretAfter(page, 'Tail');
  await page.keyboard.type(' edit');
  await expect(source(page)).toHaveValue(/Tail edit/);
  const saved = await source(page).inputValue();
  expect(saved).toContain(figure);
  expect(saved).toContain(table);
  await rebuildVisual(page);
  await expect(section.locator('td textarea')).toHaveCount(6);
});
