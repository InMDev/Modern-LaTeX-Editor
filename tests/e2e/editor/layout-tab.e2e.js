import { expect, test } from '@playwright/test';
import { readFile } from 'node:fs/promises';
import { blockExternalRequests } from '../../support/documentJourney';
import { caretAfter, doc, editor, rebuildVisual, selectText, source } from '../../support/wysiwygInsert';
import { choose, layoutPanel, openLayout } from '../../support/layoutTab';
import { inspectPdf, pdfLines } from '../../support/pdf';

const t = String.raw;
const field = (page, name) => layoutPanel(page).getByRole('spinbutton', { name, exact: true });
const undo = page => page.keyboard.press('ControlOrMeta+z');
const redo = page => page.keyboard.press('ControlOrMeta+Shift+z');
const words = label => label + ' ' + 'word '.repeat(60).trim() + '.';

test.use({ viewport: { width: 1800, height: 900 }, actionTimeout: 10_000 });
test.beforeEach(async ({ page, context, baseURL }) => {
  await blockExternalRequests(page, context, baseURL, new URL(baseURL).pathname);
});

const openDocument = (page, baseURL) => page.goto(new URL('?mode=document', baseURL).href);
async function write(page, content, shown) {
  await source(page).fill(content);
  await expect(editor(page)).toContainText(shown);
  await openLayout(page);
}

async function exportPdf(page, info, name) {
  await page.getByRole('button', { name: 'File menu' }).click();
  const downloaded = page.waitForEvent('download', { timeout: 140_000 }); // The first export loads the compiler.
  await page.getByRole('menuitem', { name: /^Export PDF/ }).click();
  const path = info.outputPath(name + '.pdf');
  await (await downloaded).saveAs(path);
  const pdf = await readFile(path);
  const box = /\/MediaBox\s*\[([^\]]+)\]/.exec(inspectPdf(pdf).text)[1].trim().split(/\s+/).map(Number);
  // pdfTeX leaves the spaces between words out of the text.
  const lines = pdfLines(pdf);
  return { width: box[2], height: box[3], lines, line: label => {
    const at = lines.findIndex(line => line.text.startsWith(label));
    return { x: lines[at].x, y: box[3] - lines[at].y, next: lines[at + 1] && { x: lines[at + 1].x, y: box[3] - lines[at + 1].y } };
  } };
}

test('size, orientation and margins from the menus set the page of the real PDF and undo one by one', async ({ page, baseURL }, info) => {
  test.setTimeout(180_000);
  await openDocument(page, baseURL);
  const original = doc('\\noindent Topmark').replace('\\begin{document}', '\\pagestyle{empty}\n\\begin{document}');
  await write(page, original, 'Topmark');
  const steps = [original];
  for (const [menu, item] of [['Size', 'A5'], ['Orientation', 'Landscape'], ['Margins', 'Narrow'], ['Line spacing', '1.5']]) {
    await choose(page, menu, item);
    await expect(source(page)).not.toHaveValue(steps.at(-1));
    steps.push(await source(page).inputValue());
  }
  expect(steps.at(-1).match(/\\geometry\{/g)).toHaveLength(1);
  await layoutPanel(page).getByRole('button', { name: 'Margins', exact: true }).click();
  await expect(page.getByRole('menuitemradio', { name: /^Narrow/ })).toHaveAttribute('aria-checked', 'true');
  // Hiding the caret for a picture would edit the page.
  await page.screenshot({ path: info.outputPath('margins-menu.png'), caret: 'initial' });
  await page.keyboard.press('Escape');
  const sheet = await editor(page).evaluate(element => element.offsetWidth / parseFloat(getComputedStyle(element).minHeight));
  expect(sheet).toBeCloseTo(210 / 148, 1);

  const pdf = await exportPdf(page, info, 'a5');
  expect(pdf.width).toBeCloseTo(210 / 25.4 * 72, 0);
  expect(pdf.height).toBeCloseTo(148 / 25.4 * 72, 0);
  expect(pdf.line('Topmark').x).toBeCloseTo(36, 0);

  await editor(page).focus();
  for (const expected of steps.slice(0, -1).reverse()) { await undo(page); await expect(source(page)).toHaveValue(expected); }
  for (const expected of steps.slice(1)) { await redo(page); await expect(source(page)).toHaveValue(expected); }
});

test('indent and spacing apply to the selected paragraph, survive a rebuild and reach the PDF', async ({ page, baseURL }, info) => {
  test.setTimeout(180_000);
  await openDocument(page, baseURL);
  const original = doc(['\\section{Heading}', words('First'), words('Second'), words('Third')].join('\n\n'));
  await write(page, original.replace('\\begin{document}', '\\usepackage[margin=1in]{geometry}\n\\begin{document}'), 'Third');
  const before = await source(page).inputValue();
  await caretAfter(page, 'Second');
  await field(page, 'Indent left (in)').fill('1.25');
  await field(page, 'Indent right (in)').fill('0.5');
  await field(page, 'Spacing before (pt)').fill('24');
  await field(page, 'Spacing after (pt)').fill('18');
  await expect(field(page, 'Indent left (in)')).toHaveValue('1.25');
  await choose(page, 'First line', 'Hanging');
  await caretAfter(page, 'First');
  await expect(field(page, 'Indent left (in)')).toHaveValue('');
  await choose(page, 'First line', 'First line');
  const formatted = await source(page).inputValue();
  expect(formatted).toMatch(/1\.25in/);
  expect(formatted.replace(/\\[a-z]+/g, '').match(/Third/g)).toHaveLength(1);

  await rebuildVisual(page);
  await caretAfter(page, 'Second');
  await expect(field(page, 'Indent left (in)')).toHaveValue('1.25');
  await expect(field(page, 'Indent right (in)')).toHaveValue('0.5');
  await expect(field(page, 'Spacing before (pt)')).toHaveValue('24');
  await expect(field(page, 'Spacing after (pt)')).toHaveValue('18');
  await expect(layoutPanel(page).getByRole('button', { name: 'First line', exact: true })).toContainText('Hang 0.5');
  await page.screenshot({ path: info.outputPath('paragraph.png') });

  const pdf = await exportPdf(page, info, 'paragraphs');
  const [first, second, third] = ['First', 'Second', 'Third'].map(pdf.line);
  expect(first.x).toBeCloseTo(72 + 36, 0);
  expect(first.next.x).toBeCloseTo(72, 0);
  expect(second.x).toBeCloseTo(72 + 90 - 36, 0);
  expect(second.next.x).toBeCloseTo(72 + 90, 0);
  const leading = second.next.y - second.y;
  const last = label => pdf.lines[pdf.lines.findIndex(line => line.text.startsWith(label)) - 1];
  expect(second.y - (pdf.height - last('Second').y) - leading).toBeCloseTo(24, 0);
  expect(third.y - (pdf.height - last('Third').y) - leading).toBeCloseTo(18, 0);
  expect(before).not.toBe(formatted);
});

test('typing in a ribbon field is one undo step and keeps the selected paragraphs', async ({ page, baseURL }) => {
  await openDocument(page, baseURL);
  await write(page, doc('Alpha text\n\nBravo text\n\nCharlie text'), 'Charlie');
  await editor(page).evaluate(root => {
    const [first, second] = root.querySelectorAll('p');
    root.focus();
    getSelection().setBaseAndExtent(first.firstChild, 2, second.firstChild, 3);
  });
  const before = await source(page).inputValue();
  await field(page, 'Indent left (in)').click();
  await page.keyboard.type('0.75');
  const margins = () => editor(page).locator('p').evaluateAll(nodes => nodes.map(node => getComputedStyle(node).marginLeft));
  await expect.poll(margins).toEqual(['72px', '72px', '0px']);
  await page.keyboard.press('ArrowUp');
  await expect(field(page, 'Indent left (in)')).toHaveValue('0.8');
  const after = await source(page).inputValue();
  await editor(page).focus();
  await undo(page);
  await expect(source(page)).toHaveValue(before);
  await redo(page);
  await expect(source(page)).toHaveValue(after);
});

test('columns follow the caret, the selection or the whole document, and breaks match the kind of columns', async ({ page, baseURL }, info) => {
  test.setTimeout(180_000);
  await openDocument(page, baseURL);
  await write(page, doc(['Above', 'Alpha', 'Bravo', 'Below'].join('\n\n')), 'Below');
  const plain = await source(page).inputValue();

  await selectText(page, 'Alpha');
  await page.keyboard.press('Shift+ArrowDown');
  await choose(page, 'Columns', 'Three');
  await expect(editor(page).locator('.texure-columns')).toHaveCSS('column-count', '3');
  await expect(editor(page).locator(':scope > p').first()).toHaveText('Above');
  await expect(source(page)).toHaveValue(/\\usepackage\{multicol\}[\s\S]*Above\s+\\begin\{multicols\}\{3\}\s+Alpha/);
  await caretAfter(page, 'Alpha');
  await choose(page, 'Breaks', 'Column break');
  await expect(source(page)).toHaveValue(/Alpha\s+\\columnbreak\s+Bravo/);
  await choose(page, 'Columns', 'Two');
  await expect(source(page)).toHaveValue(/\\begin\{multicols\}\{2\}/);
  await choose(page, 'Columns', 'One');
  await expect(source(page)).not.toHaveValue(/multicols|columnbreak/);
  await expect(editor(page).locator(':scope > p')).toContainText(['Above', 'Alpha', 'Bravo', 'Below']);
  await layoutPanel(page).getByRole('button', { name: 'Breaks', exact: true }).click();
  await expect(page.locator('[role^="menuitem"]').filter({ hasText: 'Column break' })).toBeDisabled();
  await page.keyboard.press('Escape');

  await source(page).fill(plain);
  await caretAfter(page, 'Alpha');
  await choose(page, 'Columns', 'Two');
  await expect(source(page)).toHaveValue(/\\documentclass\[twocolumn\]\{article\}/);
  await expect(editor(page)).toHaveCSS('column-count', '2');
  await caretAfter(page, 'Alpha');
  await choose(page, 'Breaks', 'Column break');
  await caretAfter(page, 'Bravo');
  await choose(page, 'Breaks', 'Page break');
  const broken = await source(page).inputValue();
  expect(broken).toMatch(/Alpha\s+\\newpage\s+Bravo\s+\\clearpage\s+Below/);
  await rebuildVisual(page);
  await expect(editor(page).locator('[data-texure-latex]')).toHaveText(['\\newpage', '\\clearpage']);
  await caretAfter(page, 'Above');
  await page.keyboard.type('!');
  await expect(source(page)).toHaveValue(broken.replace('Above', 'Above!'));
  const pdf = await exportPdf(page, info, 'columns');
  expect(pdf.line('Bravo').x - pdf.line('Alpha').x).toBeGreaterThan(150);
  expect(pdf.line('Below').x).toBeCloseTo(pdf.line('Alpha').x, 0);
});

test('a chapter sets up the page in the root file, and undo restores the root', async ({ page, baseURL }) => {
  await page.goto(baseURL);
  const main = '\\documentclass{article}\n\\usepackage[margin=1in]{geometry}\n\\usepackage{natbib}\n\\begin{document}\n\\input{one}\n\\end{document}\n';
  await source(page).fill(main);
  const file = path => page.getByRole('navigation', { name: 'Project files' }).getByRole('button', { name: path, exact: true });
  await page.getByRole('button', { name: 'New file', exact: true }).click();
  await page.getByLabel('New file name').fill('one.tex');
  await page.keyboard.press('Enter');
  await write(page, 'Chapter text.\n', 'Chapter text.');
  await choose(page, 'Orientation', 'Landscape');
  await choose(page, 'Margins', 'Wide');
  await expect(source(page)).toHaveValue('Chapter text.\n');
  await expect(page.getByRole('slider', { name: 'Left margin ruler' })).toHaveValue('2');
  await file('main.tex').click();
  await expect(source(page)).toHaveValue(/landscape/);
  await expect(source(page)).toHaveValue(/2in/);

  await file('one.tex').click();
  await openLayout(page);
  await choose(page, 'Margins', 'Narrow');
  await caretAfter(page, 'Chapter text.');
  await page.keyboard.type(' More.');
  await undo(page);
  await expect(source(page)).toHaveValue('Chapter text.\n');
  await expect(page.getByRole('slider', { name: 'Left margin ruler' })).toHaveValue('0.5');
  await undo(page);
  await expect(page.getByRole('slider', { name: 'Left margin ruler' })).toHaveValue('2');
  await redo(page);
  await expect(page.getByRole('slider', { name: 'Left margin ruler' })).toHaveValue('0.5');
});

test('ruler markers indent the paragraph, the ruler can be hidden, and menus work from the keyboard', async ({ page, baseURL }, info) => {
  await openDocument(page, baseURL);
  await write(page, doc(words('Alpha') + '\n\n' + words('Bravo')), 'Bravo');
  await caretAfter(page, 'Bravo');
  const marker = page.getByRole('slider', { name: 'Left indent' });
  await marker.focus();
  for (let i = 0; i < 4; i++) await page.keyboard.press('ArrowRight');
  await expect(field(page, 'Indent left (in)')).toHaveValue('0.2');
  await page.getByRole('slider', { name: 'First line indent' }).press('ArrowRight');
  await expect(editor(page).locator('p').nth(1)).toHaveCSS('margin-left', '19.2px');
  await expect(editor(page).locator('p').first()).toHaveCSS('margin-left', '0px');
  await page.screenshot({ path: info.outputPath('ruler.png') });

  await layoutPanel(page).getByRole('button', { name: 'Orientation', exact: true }).focus();
  await page.keyboard.press('Enter');
  await page.keyboard.press('End');
  await page.keyboard.press('Enter');
  await expect(source(page)).toHaveValue(/landscape/);
  await expect(layoutPanel(page).getByRole('button', { name: 'Orientation', exact: true })).toBeFocused();

  await page.getByRole('tab', { name: 'View', exact: true }).click();
  await page.getByRole('checkbox', { name: 'Ruler' }).uncheck();
  await expect(marker).toHaveCount(0);
  await expect(page.getByText('Autosaved on this browser')).toBeVisible();
  await page.reload();
  await expect(editor(page)).toContainText('Bravo');
  await expect(marker).toHaveCount(0);
});

test('custom LaTeX layouts lock the page controls but not breaks or paragraphs', async ({ page, baseURL }) => {
  await openDocument(page, baseURL);
  await write(page, doc('Alpha').replace('\\begin{document}', t`\setlength{\textwidth}{4in}` + '\n\\begin{document}'), 'Alpha');
  await expect(layoutPanel(page).getByText('Edit it in Source.')).toBeVisible();
  await expect(layoutPanel(page).getByRole('button', { name: 'Margins', exact: true })).toBeDisabled();
  await caretAfter(page, 'Alpha');
  await field(page, 'Indent left (in)').fill('1');
  await expect(source(page)).toHaveValue(/\\leftskip=1in/);
  await choose(page, 'Breaks', 'Page break');
  await expect(source(page)).toHaveValue(/\\newpage/);
});

test('a slow ruler drag is one undo step, also from the ruler itself', async ({ page, baseURL }) => {
  await openDocument(page, baseURL);
  await write(page, doc('Alpha text\n\nBravo text'), 'Bravo');
  const original = await source(page).inputValue();
  for (const [name, dx, dy] of [['Left indent', 96, 0], ['Left margin ruler', 96, 0], ['Top margin ruler', 0, 96]]) {
    await caretAfter(page, 'Alpha');
    const marker = page.getByRole('slider', { name, exact: true });
    const box = await marker.locator('..').boundingBox();
    const [x, y] = [box.x + box.width / 2, box.y + box.height - 3];
    await page.mouse.move(x, y);
    await page.mouse.down();
    for (let i = 1; i <= 12; i++) {
      await page.mouse.move(x + dx * i / 12, y + dy * i / 12);
      // Selection events arrive between the moves of a hand.
      await page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => setTimeout(resolve))));
    }
    await page.mouse.up();
    await expect(source(page), name).not.toHaveValue(original);
    await marker.focus();
    await undo(page);
    await expect(source(page), name).toHaveValue(original);
  }
});

test('deleting the lines that a menu added is an edit like any other', async ({ page, baseURL }) => {
  await openDocument(page, baseURL);
  await write(page, doc('Alpha'), 'Alpha');
  const before = await source(page).inputValue();
  await choose(page, 'Margins', 'Narrow');
  await expect(source(page)).not.toHaveValue(before);
  await source(page).evaluate((input, old) => {
    let start = 0;
    while (old[start] === input.value[start]) start++;
    input.focus();
    input.setSelectionRange(start, start + input.value.length - old.length);
  }, before);
  await page.keyboard.press('Backspace');
  await expect(source(page)).toHaveValue(before);
  // The ruler reads the document, so it shows whether the editor saw the deletion.
  await expect(page.getByRole('slider', { name: 'Left margin ruler' })).not.toHaveValue('0.5');
  await expect(page.getByText('Autosaved on this browser')).toBeVisible();
  await expect(source(page)).toHaveValue(before);
});

test('typing after a page break starts a line of its own, and an empty page takes formatting', async ({ page, baseURL }) => {
  await openDocument(page, baseURL);
  await write(page, doc('Bravo text\n\nCharlie text'), 'Charlie');
  await caretAfter(page, 'Bravo text');
  await choose(page, 'Breaks', 'Page break');
  await expect(field(page, 'Indent left (in)')).toBeEnabled();
  await page.keyboard.type('NEW');
  await expect(source(page)).toHaveValue(/Bravo text\s+\\newpage\s+NEW\n\nCharlie text/);
  await caretAfter(page, 'Charlie');
  await choose(page, 'Breaks', 'Page break');
  await page.keyboard.type('Then');
  await expect(source(page)).toHaveValue(/Charlie\s+\\newpage\s+Then\s*text/);

  await source(page).fill('\\documentclass{article}\n\\begin{document}\n\n\\end{document}');
  await expect(editor(page)).toHaveText('');
  await editor(page).click({ position: { x: 200, y: 160 } });
  await field(page, 'Indent left (in)').fill('1');
  await editor(page).focus();
  await page.keyboard.type('Indented');
  await expect(source(page)).toHaveValue(/\\leftskip=1in\\relax\s+Indented/);

  await source(page).fill('\\documentclass{article}\n\\begin{document}\n\\end{document}');
  await expect(editor(page)).toHaveText('');
  await choose(page, 'Columns', 'Three');
  await expect(source(page)).toHaveValue(/\\begin\{multicols\}\{3\}/);
});

test('a quote is indented in the PDF too, and both rulers open Page Setup', async ({ page, baseURL }, info) => {
  test.setTimeout(120_000);
  await openDocument(page, baseURL);
  const quote = label => `\\begin{quote}\n${label} words\n\\end{quote}`;
  await write(page, doc([quote('Quoted'), quote('Moved')].join('\n\n')), 'Moved');
  await caretAfter(page, 'Moved');
  await field(page, 'Indent left (in)').fill('1');
  await rebuildVisual(page);
  await caretAfter(page, 'Moved');
  await expect(field(page, 'Indent left (in)')).toHaveValue('1');
  const pdf = await exportPdf(page, info, 'quote');
  expect(pdf.line('Moved').x - pdf.line('Quoted').x).toBeCloseTo(72, 0);
  for (const name of ['Page ruler in inches', 'Vertical ruler in inches']) {
    const box = await page.getByRole('group', { name }).boundingBox();
    await page.mouse.dblclick(box.x + Math.min(box.width / 2, 300), box.y + Math.min(box.height / 2, 300));
    await expect(page.getByRole('dialog', { name: 'Page Setup' })).toBeVisible();
    await page.keyboard.press('Escape');
  }
});
