import { test, expect } from '@playwright/test';
import { writeFile } from 'node:fs/promises';
import { blockExternalRequests } from '../../support/documentJourney.js';

const doc = (body) => `\\documentclass{article}\n\\begin{document}\n${body}\n\\end{document}`;
const editor = (page) => page.locator('.latex-render-visual-editor');
const source = (page) => page.getByRole('textbox', { name: 'LaTeX source' });
const button = (page, name) => page.getByRole('button', { name, exact: true });
const codeInput = (page) => editor(page).locator('.texure-code-input');
const mod = process.platform === 'darwin' ? 'Meta' : 'Control';
const listing = (code) => doc(`Code sample\n\n\\begin{lstlisting}\n${code}\n\\end{lstlisting}`);

async function seedCode(page, code) {
  await source(page).fill(listing(code));
  await expect(codeInput(page)).toHaveValue(code);
}

async function selectCode(page, start, end) {
  await codeInput(page).evaluate((el, [a, b]) => { el.focus(); el.setSelectionRange(a, b); }, [start, end]);
}

const codeSelection = (page) => codeInput(page).evaluate((el) => [el.selectionStart, el.selectionEnd]);

const escape = (text) => text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

async function expectCode(page, code) {
  await expect(codeInput(page)).toHaveValue(code);
  await expect(source(page)).toHaveValue(new RegExp(`\\\\begin\\{lstlisting\\}\\n${escape(code)}\\n\\\\end\\{lstlisting\\}`));
}

async function expectSingleDocument(page, text) {
  const value = await source(page).inputValue();
  for (const marker of [/\\documentclass\{/g, /\\begin\{document\}/g, /\\end\{document\}/g]) {
    expect(value.match(marker)).toHaveLength(1);
  }
  expect(value).toMatch(/\\end\{document\}\s*$/);
  expect(value).toContain(text);
}

const blockedRequests = new WeakMap();
test.beforeEach(async ({ page, context, baseURL }, testInfo) => {
  blockedRequests.set(page, await blockExternalRequests(page, context, baseURL));
  await page.goto(new URL('?mode=document', baseURL).href);
  await expect(page).toHaveTitle('Modern LaTex');
  await expect(button(page, 'File menu')).toBeVisible();
  await expect(button(page, 'Split')).toBeVisible();
  await expect(source(page)).toHaveValue(/Rich Text and Math Demo/);
  await expect(editor(page)).toBeVisible();
  await page.screenshot({ path: testInfo.outputPath('before.png'), fullPage: true });
});
test.afterEach(async ({ page }, testInfo) => {
  await page.screenshot({ path: testInfo.outputPath('after.png'), fullPage: true });
  const body = Buffer.from(JSON.stringify(blockedRequests.get(page) || [], null, 2));
  await testInfo.attach('blocked-requests', { body, contentType: 'application/json' });
  await writeFile(testInfo.outputPath('blocked-requests.json'), body);
});

for (const [name, code, range, key, expected, selection] of [
  ['Tab indents every selected line', 'a\nb\nc', [0, 5], 'Tab', '\ta\n\tb\n\tc', [0, 8]],
  ['Tab on a partial multiline selection indents whole lines', 'alpha\nbeta', [2, 8], 'Tab', '\talpha\n\tbeta', [0, 12]],
  ['Tab on a single-line selection keeps the selected text', 'keep this', [2, 6], 'Tab', '\tkeep this', [0, 10]],
  ['Shift+Tab outdents every selected line', '\ta\n\tb\n\tc', [0, 8], 'Shift+Tab', 'a\nb\nc', [0, 5]],
  ['Shift+Tab removes a tab or up to two spaces per line', 'x\n  y\n\tz', [3, 8], 'Shift+Tab', 'x\ny\nz', [2, 5]],
  ['a selection ending at column zero leaves the next line alone', 'one\ntwo\nthree', [0, 4], 'Tab', '\tone\ntwo\nthree', [0, 4]],
  ['caret Tab inserts one tab', 'ab', [1, 1], 'Tab', 'a\tb', [2, 2]],
  ['caret Shift+Tab outdents the caret line', 'x\n\tyz', [4, 4], 'Shift+Tab', 'x\nyz', [3, 3]],
]) {
  test(`code block: ${name}, and Undo/Redo restores it`, async ({ page }) => {
    await seedCode(page, code);
    await selectCode(page, ...range);
    await page.keyboard.press(key);
    await expectCode(page, expected);
    expect(await codeSelection(page)).toEqual(selection);
    await page.keyboard.press(`${mod}+z`);
    await expectCode(page, code);
    await page.keyboard.press(`${mod}+Shift+z`);
    await expectCode(page, expected);
    await expectSingleDocument(page, 'Code sample');
  });
}

for (const range of [[0, 10], [2, 2]]) {
  test(`code block: Shift+Tab with nothing to outdent at ${range} changes nothing and moves focus`, async ({ page }) => {
    await seedCode(page, 'flat\nlines');
    await selectCode(page, ...range);
    const before = await source(page).inputValue();
    await page.keyboard.press('Shift+Tab');
    await expect(codeInput(page)).not.toBeFocused();
    await expect(codeInput(page)).toHaveValue('flat\nlines');
    await expect(source(page)).toHaveValue(before);
  });
}

const SEEDED = doc('Indent sample\n\nSecond paragraph');
const paragraph = (page, text) => editor(page).locator('p').filter({ hasText: text }).first();
const marginOf = (page, text) => paragraph(page, text).evaluate((el) => el.style.marginLeft || '');

async function seedProse(page) {
  await source(page).fill(SEEDED);
  await expect(editor(page)).toContainText('Second paragraph');
}

async function caretIn(page, text, offset) {
  await editor(page).evaluate((root, [value, at]) => {
    root.focus();
    const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
    while (walker.nextNode()) {
      const node = walker.currentNode;
      const start = node.data.indexOf(value);
      if (start < 0) continue;
      window.getSelection().setBaseAndExtent(node, start + at, node, start + at);
      return;
    }
    throw new Error(`Could not find ${value}`);
  }, [text, offset]);
  await editor(page).dispatchEvent('mouseup');
}

async function selectWords(page, text) {
  await editor(page).evaluate((root, value) => {
    root.focus();
    const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
    while (walker.nextNode()) {
      const node = walker.currentNode;
      const start = node.data.indexOf(value);
      if (start < 0) continue;
      window.getSelection().setBaseAndExtent(node, start, node, start + value.length);
      return;
    }
    throw new Error(`Could not select ${value}`);
  }, text);
  await editor(page).dispatchEvent('mouseup');
}

// Rebuilding the source from the visual editor may change blank lines only.
const layout = (text) => text.replace(/\n\s*\n/g, '\n');
const undo = (page) => page.keyboard.press(`${mod}+z`);
const redo = (page) => page.keyboard.press(`${mod}+Shift+z`);

// Filling the source is an edit too. Taking it back shows the starter document, where the history begins.
async function expectStart(page) {
  await undo(page);
  await expect(source(page)).toHaveValue(/Rich Text and Math Demo/);
  await undo(page);
  await expect(source(page)).toHaveValue(/Rich Text and Math Demo/);
  await expect(button(page, 'Undo')).toHaveAttribute('aria-disabled', 'true');
}

async function expectIndent(page, text, px) {
  await expect.poll(() => marginOf(page, text)).toBe(px ? `${px}px` : '');
  if (px) await expect(source(page)).toHaveValue(/\\leftskip/);
  else await expect(source(page)).not.toHaveValue(/\\leftskip/);
}

test('visual: Tab then Undo removes the indent, and Undo stops at the start of the file', async ({ page }) => {
  await seedProse(page);
  await caretIn(page, 'Indent sample', 3);
  await page.keyboard.press('Tab');
  await expectIndent(page, 'Indent sample', 24);
  await undo(page);
  await expectIndent(page, 'Indent sample', 0);
  await expect(editor(page)).toBeFocused();
  await expectSingleDocument(page, 'Indent sample');
  await expect(source(page)).not.toHaveValue(/Rich Text and Math Demo/);
  await redo(page);
  await expectIndent(page, 'Indent sample', 24);
  await undo(page);
  await expectIndent(page, 'Indent sample', 0);
  await expectSingleDocument(page, 'Second paragraph');
  await expectStart(page);
  await redo(page);
  await redo(page);
  await expectIndent(page, 'Indent sample', 24);
  await expect(button(page, 'Redo')).toHaveAttribute('aria-disabled', 'true');
});

test('visual: type, Tab, then Undo twice reverts indent then typing in order', async ({ page }) => {
  await seedProse(page);
  await caretIn(page, 'Indent sample', 6);
  await page.keyboard.type('XY');
  await expect(source(page)).toHaveValue(/IndentXY sample/);
  await page.keyboard.press('Tab');
  await expectIndent(page, 'IndentXY sample', 24);
  await undo(page);
  await expectIndent(page, 'IndentXY sample', 0);
  await undo(page);
  await expect(source(page)).toHaveValue(/\nIndent sample\n/);
  await expect(editor(page)).not.toContainText('XY');
  await expectStart(page);
  for (let i = 0; i < 3; i += 1) await redo(page);
  await expectIndent(page, 'IndentXY sample', 24);
});

test('visual: Tab, type, then Undo twice reverts typing then indent in order', async ({ page }) => {
  await seedProse(page);
  await caretIn(page, 'Indent sample', 6);
  await page.keyboard.press('Tab');
  await expectIndent(page, 'Indent sample', 24);
  await page.keyboard.type('XY');
  await expect(source(page)).toHaveValue(/IndentXY sample/);
  await undo(page);
  await expect(editor(page)).not.toContainText('XY');
  await expectIndent(page, 'Indent sample', 24);
  await undo(page);
  await expectIndent(page, 'Indent sample', 0);
  await expectSingleDocument(page, 'Indent sample');
});

test('visual: repeated Tab and Shift+Tab undo one step at a time, and a new edit clears redo', async ({ page }) => {
  await seedProse(page);
  await caretIn(page, 'Indent sample', 1);
  await page.keyboard.press('Tab');
  await page.keyboard.press('Tab');
  await expectIndent(page, 'Indent sample', 48);
  await page.keyboard.press('Shift+Tab');
  await expectIndent(page, 'Indent sample', 24);
  await undo(page);
  await expectIndent(page, 'Indent sample', 48);
  await undo(page);
  await expectIndent(page, 'Indent sample', 24);
  await page.keyboard.type('Q');
  await expect(source(page)).toHaveValue(/IQndent sample/);
  await redo(page);
  await expectIndent(page, 'IQndent sample', 24);
  await expect(source(page)).toHaveValue(/IQndent sample/);
});

for (const [name, check] of [
  ['Increase Indent', (page) => expectIndent(page, 'Indent sample', 24)],
  ['Bold', (page) => expect(source(page)).toHaveValue(/\\textbf\{Indent sample\}/)],
  ['Bullet List', (page) => expect(editor(page).locator('ul')).toHaveCount(1)],
  ['Numbered List', (page) => expect(editor(page).locator('ol')).toHaveCount(1)],
  ['Align Center', (page) => expect(source(page)).toHaveValue(/\\begin\{center\}/)],
]) {
  test(`ribbon: ${name} then ribbon Undo and Redo keep the document`, async ({ page }) => {
    await seedProse(page);
    await selectWords(page, 'Indent sample');
    const before = layout(await source(page).inputValue());
    await button(page, name).click();
    await check(page);
    const after = await source(page).inputValue();
    expect(layout(after)).not.toBe(before);
    await button(page, 'Undo').click();
    await expect.poll(async () => layout(await source(page).inputValue())).toBe(before);
    await expect(source(page)).toHaveValue(/\nIndent sample\n\nSecond paragraph\n/);
    await expect(editor(page).locator('p')).toHaveText(['Indent sample', 'Second paragraph']);
    await button(page, 'Redo').click();
    await expect(source(page)).toHaveValue(after);
    await button(page, 'Undo').click();
    await button(page, 'Undo').click();
    await expect(source(page)).toHaveValue(/Rich Text and Math Demo/);
    await button(page, 'Redo').click();
    await expect.poll(async () => layout(await source(page).inputValue())).toBe(before);
    await expect(source(page)).toHaveValue(/\nIndent sample\n\nSecond paragraph\n/);
    await expectSingleDocument(page, 'Second paragraph');
  });
}

test('source: Undo takes back typing in groups, then the visual edit before it, and stays in Source', async ({ page }) => {
  await seedProse(page);
  const original = await source(page).inputValue();
  await caretIn(page, 'Indent sample', 3);
  await page.keyboard.press('Tab');
  await expectIndent(page, 'Indent sample', 24);
  const indented = await source(page).inputValue();
  await source(page).click();
  await source(page).press(`${mod}+ArrowDown`);
  await page.keyboard.type('%A');
  await page.keyboard.press('Enter');
  await page.keyboard.type('%B');
  await expect(source(page)).toHaveValue(`${indented}%A\n%B`);
  const steps = [`${indented}%A\n`, `${indented}%A`, indented, original];
  for (const expected of steps) {
    await undo(page);
    await expect(source(page)).toHaveValue(expected);
    await expect(source(page)).toBeFocused();
  }
  await expectIndent(page, 'Indent sample', 0);
  for (const expected of [...steps.slice(0, -1).reverse(), `${indented}%A\n%B`]) {
    await redo(page);
    await expect(source(page)).toHaveValue(expected);
  }
  await expectIndent(page, 'Indent sample', 24);
});

test('source: Undo of a visual edit puts the caret where the source changed', async ({ page }) => {
  await seedProse(page);
  const original = await source(page).inputValue();
  await caretIn(page, 'Indent sample', 6);
  await page.keyboard.type('XY');
  await expect(source(page)).toHaveValue(/IndentXY sample/);
  await source(page).click();
  await source(page).press(`${mod}+ArrowDown`);
  await undo(page);
  await expect.poll(async () => layout(await source(page).inputValue())).toBe(layout(original));
  await expect(editor(page)).not.toContainText('XY');
  await expect(source(page)).toBeFocused();
  expect(await source(page).evaluate((el) => el.value.slice(0, el.selectionStart))).toMatch(/Indent$/);
  await redo(page);
  await expect(editor(page)).toContainText('IndentXY sample');
});

test('visual: Undo takes back a source edit first, shows it, and then goes on to the visual edits', async ({ page }) => {
  await seedProse(page);
  const original = await source(page).inputValue();
  await caretIn(page, 'Indent sample', 3);
  await page.keyboard.press('Tab');
  await expectIndent(page, 'Indent sample', 24);
  const indented = await source(page).inputValue();
  await source(page).evaluate((el) => { el.focus(); const at = el.value.indexOf('Second') + 6; el.setSelectionRange(at, at); });
  await page.keyboard.type(' typed');
  await expect(editor(page)).toContainText('Second typed paragraph');
  await caretIn(page, 'Indent sample', 3);
  await undo(page);
  await expect(source(page)).toHaveValue(indented);
  await expect(editor(page)).toContainText('Second paragraph');
  await expect(editor(page)).toBeFocused();
  expect(await editor(page).evaluate(() => getSelection().focusNode.parentElement.closest('p')?.textContent ?? getSelection().focusNode.textContent)).toBe('Second paragraph');
  await undo(page);
  await expect(source(page)).toHaveValue(original);
  await expectIndent(page, 'Indent sample', 0);
});

test('views: one history goes along through Split, Visual and Source', async ({ page }) => {
  await seedProse(page);
  const original = await source(page).inputValue();
  await caretIn(page, 'Indent sample', 3);
  await page.keyboard.press('Tab');
  await expectIndent(page, 'Indent sample', 24);
  const indented = await source(page).inputValue();
  await button(page, 'Visual').click();
  await caretIn(page, 'Indent sample', 3);
  await undo(page);
  await expect.poll(() => marginOf(page, 'Indent sample')).toBe('');
  await redo(page);
  await expect.poll(() => marginOf(page, 'Indent sample')).toBe('24px');
  await button(page, 'Source').click();
  await expect(editor(page)).toHaveCount(0);
  // The focus is still on the view button, and the key works for the open file.
  await undo(page);
  await expect(source(page)).toHaveValue(original);
  await redo(page);
  await expect(source(page)).toHaveValue(indented);
  await button(page, 'Split').click();
  await expectIndent(page, 'Indent sample', 24);
  await caretIn(page, 'Indent sample', 3);
  await undo(page);
  await expect(source(page)).toHaveValue(original);
  await expectIndent(page, 'Indent sample', 0);
});

test('code block: Undo after Tab inside code restores the code first, then the prose', async ({ page }) => {
  await seedCode(page, 'a\nb');
  await caretIn(page, 'Code sample', 4);
  await page.keyboard.type('!');
  await expect(source(page)).toHaveValue(/Code! sample/);
  await selectCode(page, 0, 3);
  await page.keyboard.press('Tab');
  await expectCode(page, '\ta\n\tb');
  await undo(page);
  await expectCode(page, 'a\nb');
  await expect(source(page)).toHaveValue(/Code! sample/);
  await undo(page);
  await expect(source(page)).toHaveValue(/Code sample/);
  await expectSingleDocument(page, 'Code sample');
  await expectCode(page, 'a\nb');
  await expectStart(page);
});

test('code block: quick typing inside code is one history step', async ({ page }) => {
  await seedCode(page, 'base');
  await selectCode(page, 4, 4);
  await page.keyboard.type('xyz');
  await expectCode(page, 'basexyz');
  await undo(page);
  await expectCode(page, 'base');
  await expect(codeInput(page)).toBeFocused();
  await redo(page);
  await expectCode(page, 'basexyz');
});

const MATH_DOC = doc('Keep $a+b$ intact.\n\nSecond paragraph');
const mathInput = (page) => editor(page).locator('.math-inline input');

async function openMath(page) {
  await source(page).fill(MATH_DOC);
  await expect(editor(page).locator('.math-inline .katex')).toBeVisible();
  await editor(page).locator('.math-inline').click();
  await expect(mathInput(page)).toBeFocused();
  await expect(mathInput(page)).toHaveValue('a+b');
}

test('math: an equation commit is one visual step and the restored equation still opens', async ({ page }) => {
  await openMath(page);
  await mathInput(page).fill('a-b');
  await mathInput(page).press('Enter');
  await expect(mathInput(page)).toHaveCount(0);
  await expect(source(page)).toHaveValue(/\$a-b\$/);
  await caretIn(page, 'Second paragraph', 2);
  await undo(page);
  await expect(source(page)).toHaveValue(/\$a\+b\$/);
  await expect(editor(page).locator('.math-inline .katex')).toBeVisible();
  await expect(mathInput(page)).toHaveCount(0);
  await redo(page);
  await expect(source(page)).toHaveValue(/\$a-b\$/);
  await editor(page).locator('.math-inline').click();
  await expect(mathInput(page)).toHaveValue('a-b');
  await mathInput(page).press('Enter');
  await expectSingleDocument(page, 'Second paragraph');
});

test('math: Undo inside an open equation input stays native to that input', async ({ page }) => {
  await openMath(page);
  await mathInput(page).press('End');
  await page.keyboard.type('c');
  await expect(mathInput(page)).toHaveValue('a+bc');
  await undo(page);
  await expect(mathInput(page)).toHaveValue('a+b');
  await expect(mathInput(page)).toBeFocused();
  await undo(page);
  await expect(mathInput(page)).toHaveValue('a+b');
  await expectSingleDocument(page, 'Keep');
  await expect(source(page)).not.toHaveValue(/Rich Text and Math Demo/);
});

test('math: ribbon Undo with an equation open does not lose the document', async ({ page }) => {
  await openMath(page);
  await button(page, 'Undo').click();
  await expect(editor(page).locator('.math-inline')).toHaveCount(1);
  await expectSingleDocument(page, 'Second paragraph');
  await expect(source(page)).toHaveValue(/\$a\+b\$/);
});

test('code block: a new block with typing and Tab undoes and redoes inside the block', async ({ page }) => {
  await seedProse(page);
  await caretIn(page, 'Second paragraph', 6);
  await page.keyboard.type('C');
  await expect(source(page)).toHaveValue(/SecondC paragraph/);
  await page.getByRole('tab', { name: 'Insert', exact: true }).click();
  await page.getByRole('tabpanel', { name: 'Insert' }).getByRole('button', { name: 'Code Block', exact: true }).click();
  await codeInput(page).focus();
  await page.keyboard.type('abc');
  await page.keyboard.press('Tab');
  await page.keyboard.type('def');
  await expect(codeInput(page)).toHaveValue('abc\tdef');
  await undo(page);
  await redo(page);
  await expect(codeInput(page)).toHaveValue('abc\tdef');
  await undo(page);
  await expect(codeInput(page)).not.toHaveValue('abc\tdef');
  const undone = await codeInput(page).inputValue();
  expect('abc\tdef'.startsWith(undone)).toBe(true);
  await redo(page);
  await expect(codeInput(page)).toHaveValue('abc\tdef');
  await expect(source(page)).toHaveValue(/abc\tdef/);
  await expect(source(page)).toHaveValue(/SecondC/);
  await expect(codeInput(page)).toBeFocused();
  await page.keyboard.type('Z');
  await expect(source(page)).toHaveValue(/abc\tdefZ/);
  await expectSingleDocument(page, 'Indent sample');
});

test('inline code: unmarking part of a code run keeps the rest as code, and Undo restores it', async ({ page }) => {
  await source(page).fill(doc('Coverage \\texttt{alpha beta} tail.'));
  await expect(editor(page).locator('code')).toHaveText('alpha beta');
  await selectWords(page, 'beta');
  await button(page, 'Inline Code').click();
  await expect(editor(page).locator('code')).toHaveText(['alpha ']);
  await expect(editor(page)).toContainText('Coverage alpha beta tail.');
  await expect(source(page)).toHaveValue(/\\texttt\{alpha ?\}\s?beta tail\./);
  expect(await page.evaluate(() => window.getSelection().toString())).toBe('beta');
  await undo(page);
  await expect(editor(page).locator('code')).toHaveText('alpha beta');
  await expect(source(page)).toHaveValue(/\\texttt\{alpha beta\} tail\./);
  await redo(page);
  await expect(editor(page).locator('code')).toHaveText(['alpha ']);
  await expectSingleDocument(page, 'tail.');
});

test('inline code: unmarking the middle of a code run splits it in two', async ({ page }) => {
  await source(page).fill(doc('Coverage \\texttt{one two three} tail.'));
  await expect(editor(page).locator('code')).toHaveText('one two three');
  await selectWords(page, 'two');
  await button(page, 'Inline Code').click();
  await expect(editor(page).locator('code')).toHaveText(['one ', ' three']);
  await expect(editor(page)).toContainText('Coverage one two three tail.');
});

test('math: committing an equation by clicking outside closes the Equation tab', async ({ page }) => {
  await openMath(page);
  const equationTab = page.getByRole('tab', { name: 'Equation', exact: true });
  await expect(equationTab).toHaveAttribute('aria-selected', 'true');
  await page.locator('header, body').first().click({ position: { x: 5, y: 5 } });
  await expect(mathInput(page)).toHaveCount(0);
  await expect(equationTab).toHaveCount(0);
  await editor(page).locator('.math-inline').click();
  await expect(equationTab).toHaveAttribute('aria-selected', 'true');
  await editor(page).locator('button[title="Confirm equation"]').click();
  await expect(mathInput(page)).toHaveCount(0);
  await expect(equationTab).toHaveCount(0);
});

const imageState = (page) => editor(page).locator('img').evaluateAll((imgs) => imgs.map((img) => ({
  loaded: img.complete && img.naturalWidth > 0,
  width: img.style.width,
  transform: img.style.transform,
  local: (img.getAttribute('src') || '').startsWith('blob:'),
})));

async function syntheticPng(page) {
  return page.evaluate(async () => {
    const canvas = document.createElement('canvas');
    canvas.width = 40;
    canvas.height = 20;
    const ctx = canvas.getContext('2d');
    ctx.fillStyle = '#d00';
    ctx.fillRect(0, 0, 40, 20);
    const blob = await new Promise((resolve) => canvas.toBlob(resolve, 'image/png'));
    return { dataUrl: canvas.toDataURL('image/png'), bytes: Array.from(new Uint8Array(await blob.arrayBuffer())) };
  });
}

async function expectImage(page, width, transform, local) {
  await expect.poll(() => imageState(page)).toEqual([{ loaded: true, width, transform, local }]);
}

async function editUndoRedo(page, check) {
  await caretIn(page, 'Alpha para', 10);
  await page.keyboard.type('E');
  await expect(source(page)).toHaveValue(/Alpha paraE/);
  await undo(page);
  await expect(source(page)).not.toHaveValue(/Alpha paraE/);
  await check();
  await redo(page);
  await expect(source(page)).toHaveValue(/Alpha paraE/);
  await check();
  await undo(page);
  await check();
  await page.keyboard.type('F');
  await expect(source(page)).toHaveValue(/Alpha paraF/);
  await check();
  await undo(page);
  await expect(source(page)).not.toHaveValue(/Alpha paraF/);
  await redo(page);
  await expect(source(page)).toHaveValue(/Alpha paraF/);
}

test('images: a data URL image keeps its size and rotation through Undo/Redo', async ({ page }) => {
  const { dataUrl } = await syntheticPng(page);
  await source(page).fill(doc(`Alpha para\n\n\\includegraphics[width=0.3\\linewidth,angle=45]{${dataUrl}}\n\nBeta para`));
  await expectImage(page, '30%', 'rotate(45deg)', false);
  await editUndoRedo(page, () => expectImage(page, '30%', 'rotate(45deg)', false));
  await expect(source(page)).toHaveValue(/includegraphics\[[^\]]*width=0\.3/);
});

for (const cached of [true, false]) {
  test(`images: a ${cached ? 'cached' : 'reloaded'} local image stays visible through Undo/Redo`, async ({ page, baseURL }) => {
    await source(page).fill(doc('Alpha para\n\nBeta para'));
    const { bytes } = await syntheticPng(page);
    await caretIn(page, 'Beta para', 9);
    await page.evaluate((data) => {
      const file = new File([new Uint8Array(data)], 'synthetic.png', { type: 'image/png' });
      const transfer = new DataTransfer();
      transfer.items.add(file);
      document.querySelector('.latex-render-visual-editor')
        .dispatchEvent(new DragEvent('drop', { dataTransfer: transfer, bubbles: true, cancelable: true }));
    }, bytes);
    await expect(editor(page).locator('img[data-texure-image-id]')).toHaveCount(1);
    const id = await editor(page).locator('img').getAttribute('data-texure-image-id');
    const body = doc(`Alpha para\n\n\\includegraphics[width=0.5\\linewidth,angle=30]{texure-image:${id}}\n\nBeta para`);
    if (!cached) {
      await source(page).fill(doc('Alpha para\n\nBeta para'));
      await expect(page.getByText('Autosaved on this browser')).toBeVisible();
      await page.goto(new URL('?mode=document', baseURL).href);
    }
    await source(page).fill(body);
    await expectImage(page, '50%', 'rotate(30deg)', true);
    await editUndoRedo(page, () => expectImage(page, '50%', 'rotate(30deg)', true));
  });
}

test('images: a slowly resolved local image does not clear Redo', async ({ page, baseURL }) => {
  await page.addInitScript(() => {
    const desc = Object.getOwnPropertyDescriptor(IDBRequest.prototype, 'onsuccess');
    Object.defineProperty(IDBRequest.prototype, 'onsuccess', {
      configurable: true,
      get() { return desc.get.call(this); },
      set(fn) {
        const gate = window.__texureIdbGate;
        desc.set.call(this, fn && gate ? function (event) { gate.then(() => fn.call(this, event)); } : fn);
      },
    });
  });
  await source(page).fill(doc('Alpha para\n\nBeta para'));
  const { bytes } = await syntheticPng(page);
  await caretIn(page, 'Beta para', 9);
  await page.evaluate((data) => {
    const file = new File([new Uint8Array(data)], 'synthetic.png', { type: 'image/png' });
    const transfer = new DataTransfer();
    transfer.items.add(file);
    document.querySelector('.latex-render-visual-editor')
      .dispatchEvent(new DragEvent('drop', { dataTransfer: transfer, bubbles: true, cancelable: true }));
  }, bytes);
  await expect(editor(page).locator('img[data-texure-image-id]')).toHaveCount(1);
  const id = await editor(page).locator('img').getAttribute('data-texure-image-id');
  await source(page).fill(doc('Alpha para\n\nBeta para'));
  await expect(page.getByText('Autosaved on this browser')).toBeVisible();
  await page.goto(new URL('?mode=document', baseURL).href);
  await expect(source(page)).toBeVisible();
  await page.evaluate(() => {
    window.__texureIdbGate = new Promise((resolve) => { window.__texureIdbRelease = resolve; });
  });
  await source(page).fill(doc(`Alpha para\n\n\\includegraphics[width=0.5\\linewidth]{texure-image:${id}}\n\nBeta para`));
  const pending = editor(page).locator('img[data-texure-image-id]');
  await expect(pending).toHaveCount(1);
  await caretIn(page, 'Alpha para', 10);
  await page.keyboard.type('E');
  await expect(source(page)).toHaveValue(/Alpha paraE/);
  await undo(page);
  await expect(source(page)).not.toHaveValue(/Alpha paraE/);
  await expect(pending).not.toHaveAttribute('draggable');
  await expect(pending).not.toHaveAttribute('src', /^blob:/);
  await page.evaluate(() => window.__texureIdbRelease());
  await expect(pending).toHaveAttribute('draggable', 'false');
  await expectImage(page, '50%', '', true);
  await redo(page);
  await expect(source(page)).toHaveValue(/Alpha paraE/);
  await expectImage(page, '50%', '', true);
});

const equationGroup = (page) => page.getByRole('tabpanel', { name: 'Equation' }).getByLabel('Group');
const paletteSymbol = (page, name) => page.getByRole('tabpanel', { name: 'Equation' }).getByRole('button', { name, exact: true });

async function openEquation(page, latex) {
  await source(page).fill(doc(`Keep $${latex}$ intact.\n\nSecond paragraph`));
  await expect(editor(page).locator('.math-inline .katex')).toBeVisible();
  await editor(page).locator('.math-inline').click();
  await expect(mathInput(page)).toHaveValue(latex);
}

async function pickSymbol(page, group, name) {
  await equationGroup(page).selectOption(group);
  await paletteSymbol(page, name).click();
}

const mathSelection = (page) => mathInput(page).evaluate((el) => [el.selectionStart, el.selectionEnd]);

async function caretInMath(page, at) {
  await mathInput(page).evaluate((el, pos) => { el.focus(); el.setSelectionRange(pos, pos); }, at);
}

test('palette: a control word before an existing letter is separated by a space', async ({ page }) => {
  await openEquation(page, 'm');
  await caretInMath(page, 0);
  await pickSymbol(page, 'greek', '\\pi');
  await expect(mathInput(page)).toHaveValue('\\pi m');
  expect(await mathSelection(page)).toEqual([4, 4]);
  await mathInput(page).press('Enter');
  await expect(source(page)).toHaveValue(/\$\\pi m\$/);
});

test('palette: a letter typed right after a control word is separated by a space', async ({ page }) => {
  await openEquation(page, 'a');
  await mathInput(page).press('End');
  await pickSymbol(page, 'operators', '\\times');
  await expect(mathInput(page)).toHaveValue('a\\times');
  await page.keyboard.type('d');
  await expect(mathInput(page)).toHaveValue('a\\times d');
  await page.keyboard.type('e');
  await expect(mathInput(page)).toHaveValue('a\\times de');
  await mathInput(page).press('Enter');
  await expect(source(page)).toHaveValue(/\$a\\times de\$/);
});

test('palette: a control word before a non-letter, then a typed letter, stays valid', async ({ page }) => {
  await openEquation(page, 'x+1');
  await caretInMath(page, 1);
  await pickSymbol(page, 'greek', '\\alpha');
  await expect(mathInput(page)).toHaveValue('x\\alpha+1');
  expect(await mathSelection(page)).toEqual([7, 7]);
  await page.keyboard.type('y');
  await expect(mathInput(page)).toHaveValue('x\\alpha y+1');
});

test('palette: digits and symbols after a control word, and brace commands, are unchanged', async ({ page }) => {
  await openEquation(page, 'z');
  await mathInput(page).press('End');
  await pickSymbol(page, 'arrows', '\\rightarrow');
  await page.keyboard.type('0');
  await expect(mathInput(page)).toHaveValue('z\\rightarrow0');
  await pickSymbol(page, 'structures', 'Fraction');
  await expect(mathInput(page)).toHaveValue('z\\rightarrow0\\frac{}{}');
  const value = await mathInput(page).inputValue();
  expect(await mathSelection(page)).toEqual([value.indexOf('{}') + 1, value.indexOf('{}') + 1]);
  await page.keyboard.type('a');
  await expect(mathInput(page)).toHaveValue('z\\rightarrow0\\frac{a}{}');
});

test('palette: moving the caret away and back does not add a space', async ({ page }) => {
  await openEquation(page, 'a');
  await mathInput(page).press('End');
  await pickSymbol(page, 'operators', '\\times');
  await mathInput(page).press('ArrowLeft');
  await mathInput(page).press('ArrowRight');
  await page.keyboard.type('b');
  await expect(mathInput(page)).toHaveValue('a\\timesb');
});

test('palette: a selection is replaced and Undo in the input reverts the insert', async ({ page }) => {
  await openEquation(page, 'abc');
  await mathInput(page).evaluate((el) => { el.focus(); el.setSelectionRange(1, 2); });
  await pickSymbol(page, 'greek', '\\pi');
  await expect(mathInput(page)).toHaveValue('a\\pi c');
  await page.keyboard.type('d');
  await expect(mathInput(page)).toHaveValue('a\\pi dc');
  await undo(page);
  await expect(mathInput(page)).toHaveValue('a\\pi c');
  await undo(page);
  await expect(mathInput(page)).toHaveValue('abc');
  await expect(mathInput(page)).toBeFocused();
  await expectSingleDocument(page, 'Second paragraph');
});

test('palette: composition right after a control word is left to the input method', async ({ page }) => {
  await openEquation(page, 'a');
  await mathInput(page).press('End');
  await pickSymbol(page, 'operators', '\\times');
  const cdp = await page.context().newCDPSession(page);
  await cdp.send('Input.imeSetComposition', { text: 'k', selectionStart: 1, selectionEnd: 1 });
  await cdp.send('Input.insertText', { text: 'k' });
  await expect(mathInput(page)).toHaveValue('a\\timesk');
  await mathInput(page).press('Escape');
  await expectSingleDocument(page, 'Second paragraph');
});

for (const stubbed of [false, true]) {
  test(`palette: ${stubbed ? 'a reported but missing native insert falls back' : 'a native insert'} with exactly one input event`, async ({ page }) => {
    await openEquation(page, 'm');
    await mathInput(page).evaluate((el, stub) => {
      window.__mathInputs = 0;
      el.addEventListener('input', () => { window.__mathInputs += 1; });
      if (stub) document.execCommand = () => true;
    }, stubbed);
    await caretInMath(page, 0);
    await pickSymbol(page, 'greek', '\\pi');
    await expect(mathInput(page)).toHaveValue('\\pi m');
    expect(await page.evaluate(() => window.__mathInputs)).toBe(1);
  });
}
