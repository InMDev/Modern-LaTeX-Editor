import { expect, test } from '@playwright/test';
import { readFile, writeFile } from 'node:fs/promises';
import { editor, source, selectText } from '../../support/wysiwygInsert';
import { blockExternalRequests } from '../../support/documentJourney';
import { pdfLines } from '../../support/pdf';

const t = String.raw;
const original = t`\documentclass{article}
\usepackage[margin=1in]{geometry} % retain shorthand
\newcommand{\marker}{original}
\pagestyle{empty}
\begin{document}

\noindent Topmark\\
Nextmark\par
\noindent\hfill Rightmark\par
\vfill
\noindent Bottommark\par

\end{document}
% preserve trailer`;

test.use({ viewport: { width: 1800, height: 900 } });
test.beforeEach(async ({ page, context, baseURL }) => {
  await blockExternalRequests(page, context, baseURL);
  await page.goto(baseURL);
  await source(page).fill(original);
  await expect(editor(page)).toContainText('Bottommark');
});

async function openLayout(page) {
  await page.getByText('Page layout', { exact: true }).click();
}

test('ruler drag previews during the gesture, groups undo, and follows keyboard and source edits at zoom', async ({ page }, info) => {
  await page.getByRole('tab', { name: 'View', exact: true }).click();
  await page.getByRole('tabpanel', { name: 'View' }).getByRole('button', { name: 'Zoom In' }).click();
  await openLayout(page);
  const ruler = page.getByRole('group', { name: 'Page ruler in inches' });
  const left = page.getByRole('slider', { name: 'Left margin ruler' });
  const right = page.getByRole('slider', { name: 'Right margin ruler' });
  const selected = 'Nextmark';
  await source(page).evaluate((input, text) => {
    const start = input.value.indexOf(text);
    input.focus();
    input.setSelectionRange(start, start + text.length, 'backward');
  }, selected);
  const box = await ruler.boundingBox();
  const center = box.y + box.height - 8;
  await page.mouse.move(box.x + box.width / 8.5, center);
  await page.mouse.down();
  await page.mouse.move(box.x + box.width * 1.5 / 8.5, center, { steps: 5 });
  await expect(left).toHaveValue('1.5');
  await expect(source(page)).toHaveValue(/left=1.5in/);
  const gutter = () => editor(page).evaluate(el => parseFloat(getComputedStyle(el).paddingLeft) / el.offsetWidth);
  expect(await gutter()).toBeCloseTo(1.5 / 8.5, 2);
  await page.mouse.move(box.x + box.width * 2 / 8.5, center, { steps: 5 });
  await page.mouse.up();
  await expect(left).toHaveValue('2');
  const adjusted = await source(page).inputValue();
  expect(await source(page).evaluate(el => el.value.slice(el.selectionStart, el.selectionEnd))).toBe(selected);
  await editor(page).focus();
  await page.keyboard.press('ControlOrMeta+z');
  await expect(source(page)).toHaveValue(original);
  await page.keyboard.press('ControlOrMeta+Shift+z');
  await expect(source(page)).toHaveValue(adjusted);
  await right.focus();
  await page.keyboard.press('ArrowLeft');
  await expect(right).toHaveValue('1.05');
  await expect(right).toBeFocused();
  await expect(page.getByLabel('Right margin (in)', { exact: true })).toHaveValue('1.05');
  const beforeSource = await source(page).inputValue();
  await source(page).fill(beforeSource.replace('right=1.05in', 'right=25.4mm'));
  await expect(right).toHaveValue('1');
  await page.screenshot({ path: info.outputPath('ruler-zoom.png') });

  const custom = original.replace('margin=1in', 'inner=1in,outer=2in,bindingoffset=1cm');
  await source(page).fill(custom);
  await expect(ruler).toHaveCount(0);
  await expect(page.getByText('Edit this custom page layout in Source.')).toBeVisible();
  await expect(source(page)).toHaveValue(custom);
});

test('editing the visual body and page layout preserves their order in undo and redo', async ({ page }) => {
  const plain = original.replace(/\\noindent Topmark[\s\S]*?Bottommark\\par/, 'Alpha and Beta');
  await source(page).fill(plain);
  await selectText(page, 'Alpha');
  await page.getByRole('button', { name: 'Bold', exact: true }).click();
  const formatted = await source(page).inputValue();
  expect(formatted).toContain('\\textbf{Alpha}');
  await openLayout(page);
  await page.getByRole('combobox', { name: 'Line spacing' }).selectOption('2');
  const double = await source(page).inputValue();
  await selectText(page, 'Beta');
  await page.getByRole('button', { name: 'Italic', exact: true }).click();
  const final = await source(page).inputValue();
  expect(final).toContain('\\textit{Beta}');
  await editor(page).focus();
  for (const expected of [double, formatted, plain]) {
    await page.keyboard.press('ControlOrMeta+z');
    await expect(source(page)).toHaveValue(expected);
  }
  for (const expected of [formatted, double, final]) {
    await page.keyboard.press('ControlOrMeta+Shift+z');
    await expect(source(page)).toHaveValue(expected);
  }
});

test('changing layout preserves source selections and the line endings of an opened CRLF file', async ({ page }) => {
  await page.evaluate(() => { delete window.showOpenFilePicker; });
  const imported = original.replace('margin=1in', 'margin=1in,left=25.4mm').replaceAll('\n', '\r\n');
  await page.getByRole('button', { name: 'File menu' }).click();
  const chooser = page.waitForEvent('filechooser');
  await page.getByRole('menuitem', { name: /^Open/ }).click();
  await (await chooser).setFiles({ name: 'Layout.tex', mimeType: 'text/plain', buffer: Buffer.from(imported) });
  await expect(source(page)).toHaveValue(imported.replaceAll('\r\n', '\n'));
  await openLayout(page);
  await source(page).evaluate(input => {
    const start = input.value.indexOf('Bottommark');
    input.focus();
    input.setSelectionRange(start, start + 10, 'backward');
  });
  await page.getByRole('spinbutton', { name: 'Left margin (in)' }).fill('1.5');
  await page.getByRole('combobox', { name: 'Line spacing' }).selectOption('2');
  expect(await source(page).evaluate(input => [input.value.slice(input.selectionStart, input.selectionEnd), input.selectionDirection])).toEqual(['Bottommark', 'backward']);
  await page.getByRole('button', { name: 'File menu' }).click();
  const download = page.waitForEvent('download');
  await page.getByRole('menuitem', { name: /^Save\b/ }).click();
  const expected = imported.replace('25.4mm', '1.5in').replace(t`\begin{document}`, t`\linespread{2}` + '\r\n' + t`\begin{document}`);
  expect(await readFile(await (await download).path(), 'utf8')).toBe(expected);
});

async function exportLines(page, info, name) {
  await page.getByRole('button', { name: 'File menu' }).click();
  const downloadEvent = page.waitForEvent('download');
  const failed = page.waitForEvent('dialog').then(async dialog => {
    const reason = dialog.message();
    await dialog.dismiss();
    throw new Error(reason);
  });
  await page.getByRole('menuitem', { name: /^Export PDF/ }).click();
  const download = await Promise.race([downloadEvent, failed]);
  const path = info.outputPath(name + '.pdf');
  await download.saveAs(path);
  const lines = pdfLines(await readFile(path));
  await writeFile(info.outputPath(name + '.json'), JSON.stringify(lines, null, 2));
  return Object.fromEntries(lines.map(line => [line.text, line]));
}

test('all four visual margins and line spacing move the corresponding text in a real browser PDF', async ({ page }, info) => {
  test.setTimeout(180000);
  const initial = await exportLines(page, info, 'baseline');
  await openLayout(page);
  for (const [side, value] of [['Left', '1.5'], ['Right', '1.25'], ['Top', '0.5'], ['Bottom', '1.75']]) {
    await page.getByLabel(side + ' margin (in)', { exact: true }).fill(value);
  }
  await page.getByRole('combobox', { name: 'Line spacing' }).selectOption('1.5');
  await expect(editor(page)).toHaveCSS('padding-top', '48px');
  await expect(editor(page)).toHaveCSS('padding-bottom', '168px');
  expect(await editor(page).evaluate(root => getComputedStyle(root, '::before').bottom)).toBe('168px');
  const saved = await source(page).inputValue();
  expect(saved.replace(/\\geometry\{[^}]+\}\n\\linespread\{1\.5\}\n/, '')).toBe(original);
  await writeFile(info.outputPath('layout.tex'), saved);
  await page.getByRole('button', { name: 'Source', exact: true }).click();
  await page.getByRole('button', { name: 'Split', exact: true }).click();
  await expect(source(page)).toHaveValue(saved);
  await expect(editor(page)).toHaveCSS('line-height', '24px');
  const modified = await exportLines(page, info, 'adjusted');
  for (const text of ['Topmark', 'Nextmark', 'Rightmark', 'Bottommark']) {
    expect(initial[text], text).toBeDefined();
    expect(modified[text], text).toBeDefined();
  }
  expect(modified.Topmark.x - initial.Topmark.x).toBeCloseTo(36, 0);
  expect(modified.Rightmark.x - initial.Rightmark.x).toBeCloseTo(-18, 0);
  expect(modified.Topmark.y - initial.Topmark.y).toBeCloseTo(36, 0);
  expect(modified.Bottommark.y - initial.Bottommark.y).toBeCloseTo(54, 0);
  expect((modified.Topmark.y - modified.Nextmark.y) / (initial.Topmark.y - initial.Nextmark.y)).toBeCloseTo(1.5, 2);
});
