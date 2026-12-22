import { test, expect } from '@playwright/test';
import { readFile, writeFile } from 'node:fs/promises';
import { inflateSync, constants as zlibConstants } from 'node:zlib';
import { blockExternalRequests } from '../../support/documentJourney.js';

const doc = (body) => `\\documentclass{article}\n\\begin{document}\n${body}\n\\end{document}`;
const editor = (page) => page.locator('.latex-render-visual-editor');
const source = (page) => page.getByRole('textbox', { name: 'LaTeX source' });
const button = (page, name) => page.getByRole('button', { name, exact: true });

async function selectOccurrence(page, text, occurrence) {
  await editor(page).evaluate((root, [value, wanted]) => {
    root.focus();
    const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
    let seen = 0;
    while (walker.nextNode()) {
      const node = walker.currentNode;
      if (node.data.trim() !== value) continue;
      if (seen++ !== wanted) continue;
      const start = node.data.indexOf(value);
      window.getSelection().setBaseAndExtent(node, start, node, start + value.length);
      return;
    }
    throw new Error(`Could not select ${value} #${wanted}`);
  }, [text, occurrence]);
  await editor(page).dispatchEvent('mouseup');
}

async function rebuildVisual(page) {
  await button(page, 'Source').click();
  await expect(editor(page)).toHaveCount(0);
  await button(page, 'Split').click();
  await expect(editor(page)).toBeVisible();
}

// pdfTeX writes each line as `x y Td [(...)k(...)]TJ` with Td relative to the previous line start inside BT/ET.
function pdfLines(buffer) {
  const raw = buffer.toString('latin1');
  const streams = [];
  const re = /stream\r?\n/g;
  let m;
  while ((m = re.exec(raw))) {
    const start = m.index + m[0].length;
    const end = raw.indexOf('endstream', start);
    try {
      streams.push(inflateSync(buffer.subarray(start, end), { finishFlush: zlibConstants.Z_SYNC_FLUSH }).toString('latin1'));
    } catch { /* not a deflated stream */ }
  }
  const lines = [];
  for (const s of streams.filter((t) => /\bBT\b/.test(t))) {
    let x = 0; let y = 0; const nums = []; let strings = null;
    for (let i = 0; i < s.length;) {
      const c = s[i];
      if (/\s/.test(c)) { i += 1; continue; }
      if (c === '(') {
        let depth = 1; let out = ''; i += 1;
        while (i < s.length && depth) {
          const ch = s[i];
          if (ch === '\\') { const oct = s.slice(i + 1).match(/^[0-7]{1,3}/); if (oct) { out += String.fromCharCode(parseInt(oct[0], 8)); i += 1 + oct[0].length; } else { out += s[i + 1]; i += 2; } continue; }
          if (ch === '(') depth += 1;
          if (ch === ')' && --depth === 0) { i += 1; break; }
          out += ch; i += 1;
        }
        if (strings) strings.push(out); else lines.push({ x, y, text: out });
        continue;
      }
      if (c === '[') { strings = []; i += 1; continue; }
      if (c === ']') { i += 1; continue; }
      const tok = s.slice(i).match(/^[^\s()[\]<>/]+|^\/[^\s()[\]<>/]*|^<[^>]*>|^./)[0];
      i += tok.length;
      if (/^-?(?:\d+\.?\d*|\.\d+)$/.test(tok)) { nums.push(Number(tok)); continue; }
      if (tok === 'BT') { x = 0; y = 0; }
      else if (tok === 'Td' || tok === 'TD') { x += nums.at(-2); y += nums.at(-1); }
      else if (tok === 'Tm') { x = nums.at(-2); y = nums.at(-1); }
      else if (tok === 'TJ' && strings) { lines.push({ x, y, text: strings.join('') }); strings = null; }
      nums.length = 0;
    }
  }
  return lines;
}

async function exportPdfLines(page, testInfo, name) {
  page.on('dialog', (dialog) => dialog.dismiss());
  const downloadEvent = page.waitForEvent('download');
  const alertEvent = page.waitForEvent('dialog');
  downloadEvent.catch(() => {});
  alertEvent.catch(() => {});
  await button(page, 'File menu').click();
  await page.getByRole('menuitem', { name: /^Export PDF/ }).click();
  const outcome = await Promise.race([
    downloadEvent.then((download) => ({ download })),
    alertEvent.then((dialog) => ({ alert: dialog.message() })),
  ]);
  if (outcome.alert) throw new Error(outcome.alert);
  const pdfPath = testInfo.outputPath(`${name}.pdf`);
  await outcome.download.saveAs(pdfPath);
  const lines = pdfLines(await readFile(pdfPath));
  await writeFile(testInfo.outputPath(`${name}-lines.json`), JSON.stringify(lines, null, 2));
  return lines;
}

const blockedRequests = new WeakMap();
test.use({ viewport: { width: 1920, height: 900 } });
test.beforeEach(async ({ page, context, baseURL }) => {
  blockedRequests.set(page, await blockExternalRequests(page, context, baseURL));
  await page.goto(baseURL);
  await expect(page).toHaveTitle('Modern LaTex');
  await expect(editor(page)).toBeVisible();
});
test.afterEach(async ({ page }, testInfo) => {
  await writeFile(testInfo.outputPath('blocked-requests.json'), JSON.stringify(blockedRequests.get(page) || [], null, 2));
});

const PAIRS = [
  ['Align Left', 'left', 'flushleft', 'Pairleft marker', 18],
  ['Align Center', 'center', 'center', 'Pairctr marker', 9],
  ['Align Right', 'right', 'flushright', 'Pairright marker', 0],
  ['Justify', 'justify', 'justify', 'Pairjust marker', 18],
];
const words = (prefix) => Array.from({ length: 60 }, (_, i) => `${prefix}${String.fromCharCode(97 + (i % 26))}`).join(' ');
const WRAP_CONTROL = words('Cwrap');
const WRAP_INDENT = words('Iwrap');
// Two-letter words keep a flush-right line's slack below the 18pt indent, so a lost indent shows in the PDF.
const shortWords = (letter) => Array.from({ length: 160 }, (_, i) => `${letter}${String.fromCharCode(97 + (i % 26))}`).join(' ');
const RIGHT_CONTROL = shortWords('K');
const RIGHT_INDENT = shortWords('J');

test('a visual footnote exports at the foot of the page below its reference', async ({ page }, testInfo) => {
  test.setTimeout(150000);
  await source(page).fill(doc('Reference'));
  await selectOccurrence(page, 'Reference', 0);
  await page.getByRole('tab', { name: 'Insert', exact: true }).click();
  await button(page, 'Insert footnote').click();
  const dialog = page.getByRole('dialog', { name: 'Insert footnote' });
  await dialog.getByLabel('Footnote text').fill('Supplement');
  await dialog.getByRole('button', { name: 'Insert footnote' }).click();
  await expect(source(page)).toHaveValue(/Reference\\footnote\{Supplement\}/);
  const lines = await exportPdfLines(page, testInfo, 'footnote');
  const reference = lines.find((line) => line.text.includes('Reference'));
  const footnote = lines.find((line) => line.text.includes('Supplement'));
  expect(reference).toBeDefined();
  expect(footnote).toBeDefined();
  expect(reference.y - footnote.y).toBeGreaterThan(300);
});

test('code blocks export every offered language and match the visual tab width and line spacing', async ({ page }, testInfo) => {
  test.setTimeout(5 * 60 * 1000);
  const listing = (code) => `\\begin{lstlisting}\n${code}\n\\end{lstlisting}`;
  const blocks = editor(page).locator('.texure-codeblock');
  await source(page).fill(doc(listing('Sample')));
  await expect(blocks).toHaveCount(1);
  const languages = await blocks.locator('option').evaluateAll((options) => options.map((opt) => opt.value));
  expect(languages).toContain('python');
  const markers = languages.map((_, i) => `Marker${String.fromCharCode(65 + i)}`);
  const measured = 'Origin\n    Spaces\n\tTabstop\n\nFinalrow';
  await source(page).fill(doc([listing(measured), ...markers.map(listing)].join('\n\n')));
  await expect(blocks).toHaveCount(1 + languages.length);
  for (const [i, language] of languages.entries()) {
    const block = blocks.nth(i + 1);
    await block.hover();
    await block.locator('select').selectOption(language);
  }
  await rebuildVisual(page);
  for (const [i, language] of languages.entries()) {
    await expect(blocks.nth(i + 1).locator('select')).toHaveValue(language);
  }

  const visual = await blocks.first().locator('textarea').evaluate(async (input) => {
    await document.fonts.ready;
    const style = getComputedStyle(input);
    const ctx = document.createElement('canvas').getContext('2d');
    ctx.font = `${style.fontSize} ${style.fontFamily}`;
    const block = input.closest('.texure-codeblock');
    return {
      line: parseFloat(style.lineHeight),
      space: ctx.measureText(' ').width,
      tab: Number(style.tabSize),
      height: input.offsetHeight,
      nextBlock: block.nextElementSibling.offsetTop - block.offsetTop,
    };
  });
  await writeFile(testInfo.outputPath('code-block-visual.json'), JSON.stringify(visual, null, 2));
  const lines = await exportPdfLines(page, testInfo, 'code-blocks');
  for (const marker of markers) expect(lines.filter((line) => line.text === marker), marker).toHaveLength(1);
  const position = (text) => {
    const matches = lines.filter((line) => line.text === text);
    expect(matches, text).toHaveLength(1);
    return matches[0];
  };
  const origin = position('Origin');
  const spaces = position('Spaces');
  const tab = position('Tabstop');
  const end = position('Finalrow');
  // PDF user units are 1/72 inch; CSS pixels are 1/96 inch.
  expect(spaces.x - origin.x).toBeCloseTo(4 * visual.space * 0.75, 0);
  expect(tab.x - origin.x).toBeCloseTo(visual.tab * visual.space * 0.75, 0);
  expect(origin.y - spaces.y).toBeCloseTo(visual.line * 0.75, 0);
  expect(tab.y - end.y).toBeCloseTo(2 * visual.line * 0.75, 0);
  expect(origin.y - position(markers[0]).y).toBeCloseTo(visual.nextBlock * 0.75, 0);
  expect(visual.height).toBeCloseTo(5 * visual.line, 0);
});

test('aligned indents from Tab keep their alignment and real indent in the exported PDF', async ({ page }, testInfo) => {
  test.setTimeout(5 * 60 * 1000);
  // Paragraphs are justified by default, so the Justify pair starts centered to make Justify an explicit change.
  const pair = ([name, , , text]) => (name === 'Justify' ? [text, text].map((t) => `\\begin{center}\n${t}\n\\end{center}`) : [text, text]);
  const body = [...PAIRS.flatMap(pair), WRAP_CONTROL, WRAP_INDENT, RIGHT_CONTROL, RIGHT_INDENT, 'Leave this alone.'].join('\n\n');
  await source(page).fill(doc(body));
  await expect(editor(page)).toContainText('Leave this alone.');

  // Each pair: the first copy is the aligned control, the second is aligned and indented with Tab.
  for (const [name, , , text] of PAIRS) {
    for (const occurrence of [0, 1]) {
      await selectOccurrence(page, text, occurrence);
      await button(page, name).click();
    }
    await selectOccurrence(page, text, 1);
    await page.keyboard.press('Tab');
  }
  for (const text of [WRAP_CONTROL, WRAP_INDENT]) {
    await selectOccurrence(page, text, 0);
    await button(page, 'Align Left').click();
  }
  await selectOccurrence(page, WRAP_INDENT, 0);
  await page.keyboard.press('Tab');
  for (const text of [RIGHT_CONTROL, RIGHT_INDENT]) {
    await selectOccurrence(page, text, 0);
    await button(page, 'Align Right').click();
  }
  await selectOccurrence(page, RIGHT_INDENT, 0);
  await page.keyboard.press('Tab');

  const latex = await source(page).inputValue();
  await writeFile(testInfo.outputPath('align-indent.tex'), latex);
  for (const [, , env, text] of PAIRS) {
    expect(latex).toContain(`\\begin{${env}}\n{\\advance\\leftskip by 18pt\\relax\n${text}\n\\par}\n\\end{${env}}`);
    expect(latex).toContain(`\\begin{${env}}\n${text}\n\\end{${env}}`);
  }
  expect(latex).toContain(`\\begin{flushright}\n{\\advance\\leftskip by 18pt\\relax\n${RIGHT_INDENT}\n\\par}\n\\end{flushright}`);
  expect(latex).not.toMatch(/\\leftskip=18pt\\relax\s*\\begin\{(?:flushleft|center|flushright|justify)\}/);

  await rebuildVisual(page);
  const blocks = (text) => editor(page).getByText(text, { exact: true });
  for (const [, mode, , text] of PAIRS) {
    await expect(blocks(text)).toHaveCount(2);
    await expect(blocks(text).nth(0)).toHaveCSS('text-align', mode);
    await expect(blocks(text).nth(1)).toHaveCSS('text-align', mode);
    await expect(blocks(text).nth(1)).toHaveCSS('margin-left', '24px');
  }
  await expect(source(page)).toHaveValue(latex);

  const lines = await exportPdfLines(page, testInfo, 'align-indent');

  // Compared with the same text in the same alignment, so fonts and page geometry cancel out.
  for (const [, , , text, shift] of PAIRS) {
    const found = lines.filter((l) => l.text === text.replace(/\s+/g, ''));
    expect(found, text).toHaveLength(2);
    const [control, indented] = found[0].y > found[1].y ? found : [found[1], found[0]];
    expect(indented.x - control.x, text).toBeCloseTo(shift, 0);
  }
  const controlLines = lines.filter((l) => l.text.startsWith('Cwrap'));
  const indentLines = lines.filter((l) => l.text.startsWith('Iwrap'));
  expect(controlLines.length).toBeGreaterThan(1);
  expect(indentLines.length).toBeGreaterThan(1);
  for (const line of indentLines) expect(line.x - controlLines[0].x).toBeCloseTo(18, 0);

  // Wrapped flush-right: the control's full lines reach into the indent; the indented lines never do,
  // yet still fill up to it, so the indent narrowed the measure rather than shifting the text.
  const margin = controlLines[0].x;
  const rightControl = lines.filter((l) => /^K[a-z]/.test(l.text));
  const rightIndent = lines.filter((l) => /^J[a-z]/.test(l.text));
  expect(rightControl.length).toBeGreaterThan(2);
  expect(rightIndent.length).toBeGreaterThan(2);
  expect(Math.min(...rightControl.map((l) => l.x)) - margin).toBeLessThan(17.5);
  for (const line of rightIndent) expect(line.x - margin).toBeGreaterThan(17.5);
  expect(Math.min(...rightIndent.map((l) => l.x)) - margin).toBeLessThan(18 + 17.5);
  expect(blockedRequests.get(page).filter((url) => /\/api\/|localhost:5001|latexonline\.cc|rtex\.probably\.rocks/i.test(url))).toEqual([]);
});

test('nested and multi-paragraph aligned indents stay relative in the PDF after a visual edit', async ({ page }, testInfo) => {
  test.setTimeout(5 * 60 * 1000);
  const adv = (body) => `{\\advance\\leftskip by 18pt\\relax\n${body}\n\\par}`;
  const env = (name, body) => `\\begin{${name}}\n${body}\n\\end{${name}}`;
  const body = [
    env('flushleft', 'Nest marker'),
    env('flushleft', adv(`Nest marker\n${adv('Nest marker')}`)),
    env('center', 'Multi marker'),
    env('center', adv('Multi marker\n\nMulti marker')),
    'Edit me',
  ].join('\n\n');
  await source(page).fill(doc(body));
  await expect(editor(page)).toContainText('Edit me');

  // A visual edit elsewhere re-serializes the whole document from the editor.
  await selectOccurrence(page, 'Edit me', 0);
  await button(page, 'Bold').click();
  await expect(source(page)).toHaveValue(/\\textbf\{Edit me\}/);
  const latex = await source(page).inputValue();
  await writeFile(testInfo.outputPath('nested.tex'), latex);
  expect(latex).not.toMatch(/\\leftskip=/);
  expect(latex.match(/\\advance\\leftskip by 18pt/g)).toHaveLength(3);

  const lines = await exportPdfLines(page, testInfo, 'nested');
  const xs = (text) => lines.filter((l) => l.text === text).sort((a, b) => b.y - a.y).map((l) => l.x);
  const [nestControl, nestOuter, nestInner] = xs('Nestmarker');
  expect(nestOuter - nestControl).toBeCloseTo(18, 0);
  expect(nestInner - nestControl).toBeCloseTo(36, 0);
  const [multiControl, ...multi] = xs('Multimarker');
  expect(multi).toHaveLength(2);
  for (const x of multi) expect(x - multiControl).toBeCloseTo(9, 0);
});

test('nested absolute indents from existing source keep their PDF position after a visual edit', async ({ page }, testInfo) => {
  test.setTimeout(5 * 60 * 1000);
  const abs = (len, body) => `{\\leftskip=${len}\\relax\n${body}\n\\par}`;
  const adv = (body) => `{\\advance\\leftskip by 18pt\\relax\n${body}\n\\par}`;
  const body = [
    abs('18pt', `Alpha outer\n\n${abs('36pt', 'Alpha inner')}`),
    abs('18pt', `Beta outer\n\n${abs('18pt', 'Beta inner')}`),
    `\\begin{flushleft}\n${adv(`Gamma outer\n\n${abs('10pt', 'Gamma inner')}`)}\n\\end{flushleft}`,
    abs('2em', `Delta outer\n\n${abs('3em', 'Delta inner')}`),
    'Edit me',
  ].join('\n\n');
  const markers = ['Alphaouter', 'Alphainner', 'Betaouter', 'Betainner', 'Gammaouter', 'Gammainner', 'Deltaouter', 'Deltainner'];
  const positions = (lines) => Object.fromEntries(markers.map((m) => [m, lines.filter((l) => l.text === m).map((l) => l.x)]));

  await source(page).fill(doc(body));
  await expect(editor(page)).toContainText('Edit me');
  const before = positions(await exportPdfLines(page, testInfo, 'nested-absolute-source'));
  for (const m of markers) expect(before[m], m).toHaveLength(1);
  expect(before.Alphainner[0] - before.Alphaouter[0]).toBeCloseTo(18, 0);
  expect(before.Betainner[0] - before.Betaouter[0]).toBeCloseTo(0, 0);
  expect(before.Gammainner[0] - before.Gammaouter[0]).toBeCloseTo(-8, 0);

  // Every nested group stays editable rather than becoming a raw source block.
  await expect(editor(page).locator('[data-texure-latex]')).toHaveCount(0);
  await expect(editor(page).getByText('Alpha inner', { exact: true })).not.toHaveAttribute('contenteditable', 'false');

  await selectOccurrence(page, 'Edit me', 0);
  await button(page, 'Bold').click();
  await expect(source(page)).toHaveValue(/\\textbf\{Edit me\}/);
  const latex = await source(page).inputValue();
  await writeFile(testInfo.outputPath('nested-absolute-saved.tex'), latex);
  expect(latex).toContain('{\\advance\\leftskip by 18pt\\relax\nAlpha inner\n\\par}');
  expect(latex).toContain('{\\advance\\leftskip by 1em\\relax\nDelta inner\n\\par}');

  const after = positions(await exportPdfLines(page, testInfo, 'nested-absolute-saved'));
  for (const m of markers) {
    expect(after[m], m).toHaveLength(1);
    expect(after[m][0] - before[m][0], m).toBeCloseTo(0, 0);
  }
});

test('absolute indents inside center and flushright from existing source keep their PDF position after a visual edit', async ({ page }, testInfo) => {
  test.setTimeout(5 * 60 * 1000);
  const groups = [
    '{\\leftskip=18pt\\relax\nCtrabs marker\n\\par}',
    '{\\leftskip=18pt\\relax\nRgtabs marker\n\\par}',
    '{\\leftskip=10pt\\relax\nInhabs marker\n\\par}',
  ];
  const body = [
    `\\begin{center}\n${groups[0]}\n\\end{center}`,
    `\\begin{flushright}\n${groups[1]}\n\\end{flushright}`,
    `\\begin{center}\n{\\advance\\leftskip by 18pt\\relax\nInhouter marker\n\n${groups[2]}\n\\par}\n\\end{center}`,
    'Edit me',
  ].join('\n\n');
  const markers = ['Ctrabsmarker', 'Rgtabsmarker', 'Inhoutermarker', 'Inhabsmarker'];
  const positions = (lines) => Object.fromEntries(markers.map((m) => [m, lines.filter((l) => l.text === m).map((l) => l.x)]));

  await source(page).fill(doc(body));
  await expect(editor(page)).toContainText('Edit me');
  const before = positions(await exportPdfLines(page, testInfo, 'aligned-absolute-source'));
  for (const m of markers) expect(before[m], m).toHaveLength(1);

  // TeX replaces the environment's stretchable leftskip, so these lines are not centered or flush right;
  // only the exact source reproduces that, so each group is kept as a raw block.
  await expect(editor(page).locator('[data-texure-latex]')).toHaveCount(3);

  await selectOccurrence(page, 'Edit me', 0);
  await button(page, 'Bold').click();
  await expect(source(page)).toHaveValue(/\\textbf\{Edit me\}/);
  const latex = await source(page).inputValue();
  await writeFile(testInfo.outputPath('aligned-absolute-saved.tex'), latex);
  for (const group of groups) expect(latex).toContain(group);

  const after = positions(await exportPdfLines(page, testInfo, 'aligned-absolute-saved'));
  for (const m of markers) {
    expect(after[m], m).toHaveLength(1);
    expect(after[m][0] - before[m][0], m).toBeCloseTo(0, 0);
  }
});
