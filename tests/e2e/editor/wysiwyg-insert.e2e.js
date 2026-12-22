import { test, expect } from '@playwright/test';
import fc from 'fast-check';
import { writeFile } from 'node:fs/promises';
import { blockExternalRequests } from '../../support/documentJourney.js';
import {
  ALLOWED_BLOCKED,
  SAMPLE,
  caretAfter,
  caretOf,
  editor,
  equationPanel,
  insertButton,
  insertButtons,
  literal,
  modal,
  openInsertTab,
  rebuildVisual,
  seed,
  selectText,
  source,
  syntheticPng,
} from '../../support/wysiwygInsert.js';

const blockedByPage = new WeakMap();

test.beforeEach(async ({ page, context, baseURL }, testInfo) => {
  blockedByPage.set(page, await blockExternalRequests(page, context, baseURL));
  await page.goto(baseURL);
  await expect(page).toHaveTitle('Modern LaTex');
  await expect(page.getByRole('button', { name: 'File menu' })).toBeVisible();
  await expect(page.getByRole('button', { name: 'Split', exact: true })).toBeVisible();
  await expect(source(page)).toHaveValue(/Rich Text and Math Demo/);
  await expect(editor(page)).toBeVisible();
  await page.screenshot({ path: testInfo.outputPath('before.png'), fullPage: true });
  await seed(page);
  await caretAfter(page, SAMPLE);
  await openInsertTab(page);
});

test.afterEach(async ({ page }, testInfo) => {
  const blocked = blockedByPage.get(page) || [];
  const body = JSON.stringify(blocked, null, 2);
  await testInfo.attach('blocked-requests', { body, contentType: 'application/json' });
  await writeFile(testInfo.outputPath('blocked-requests.json'), body);
  await page.screenshot({ path: testInfo.outputPath('result.png'), fullPage: true });
  expect(blocked.filter((url) => !ALLOWED_BLOCKED.has(url))).toEqual([]);
});

test('code block keeps a multiline paste in its textarea', async ({ page }) => {
  await insertButton(page, 'codeBlock').click();
  const code = editor(page).locator('.texure-code-input');
  await expect(code).toBeFocused();
  const pasted = 'if (a < b) {\n\treturn "&";\n}';
  const allowed = await code.evaluate((field, text) => {
    const clipboardData = new DataTransfer();
    clipboardData.setData('text/plain', text);
    clipboardData.setData('text/html', '<b>formatted clipboard preview</b>');
    return field.dispatchEvent(new ClipboardEvent('paste', { bubbles: true, cancelable: true, clipboardData }));
  }, pasted);
  expect(allowed).toBe(true);
  // A synthetic paste has no native default action. Deliver its text to the still-focused field.
  await page.keyboard.insertText(pasted);
  await expect(code).toHaveValue(pasted);
  await expect(source(page)).toHaveValue(literal(`\\begin{lstlisting}\n${pasted}\n\\end{lstlisting}`));
  await expect(editor(page).locator('p').first()).toHaveText(SAMPLE);
  await expect(editor(page)).not.toContainText('formatted clipboard preview');
});

test('every Insert ribbon action is visible', async ({ page }) => {
  await expect(page.getByRole('tabpanel', { name: 'Insert' }).getByRole('button')).toHaveCount(Object.keys(insertButtons).length);
  for (const key of Object.keys(insertButtons)) {
    await expect(insertButton(page, key), key).toBeVisible();
  }
});

test('code block handles virtual-keyboard deletion without a hardware keydown', async ({ page }) => {
  await insertButton(page, 'codeBlock').click();
  const code = editor(page).locator('.texure-code-input');
  await expect(code).toBeFocused();
  const canceled = await code.evaluate((field) => !field.dispatchEvent(new InputEvent('beforeinput', {
    bubbles: true, cancelable: true, inputType: 'deleteContentBackward',
  })));
  expect(canceled).toBe(true);
  await expect(code).toHaveCount(0);
  await expect(source(page)).not.toHaveValue(/\\begin\{lstlisting\}/);
  await expect(editor(page)).toBeFocused();
});

for (const { label, button, field, tag, typed, sourcePattern } of [
  { label: 'inline', button: 'inlineEquation', field: '.math-inline input', tag: '.math-inline', typed: 'x^2+y', sourcePattern: '$x^2+y$' },
  { label: 'display', button: 'displayEquation', field: '.math-block textarea', tag: '.math-block', typed: 'E=mc^2', sourcePattern: '\\[\nE=mc^2\n\\]' },
]) {
  test(`${label} equation is edited, confirmed, rendered and serialized`, async ({ page }) => {
    await insertButton(page, button).click();
    const input = editor(page).locator(field);
    await expect(input).toBeFocused();
    await expect(input).toHaveAttribute('placeholder', 'click me to edit the equation');
    await expect(page.getByRole('tab', { name: 'Equation', exact: true })).toHaveAttribute('aria-selected', 'true');

    await input.pressSequentially(typed);
    await expect(input).toHaveValue(typed);
    await expect(page.locator('body > div[style*="position: fixed"] .katex')).toBeVisible();
    await expect(source(page)).toHaveValue(literal(sourcePattern));

    await editor(page).locator('button[title="Confirm equation"]').click();
    const math = editor(page).locator(tag);
    await expect(input).toHaveCount(0);
    await expect(math.locator('.katex')).toBeVisible();
    await expect(math).toHaveAttribute('data-latex', encodeURIComponent(typed));
    await expect(source(page)).toHaveValue(literal(sourcePattern));
    await expect(source(page)).toHaveValue(literal(SAMPLE));

    await rebuildVisual(page);
    await expect(editor(page).locator(`${tag} .katex`)).toBeVisible();
    expect(decodeURIComponent(await editor(page).locator(tag).getAttribute('data-latex')).trim()).toBe(typed);
    await editor(page).locator(tag).click();
    await expect(editor(page).locator(field)).toHaveValue(label === 'display' ? `\n${typed}\n` : typed);
    await editor(page).locator('button[title="Confirm equation"]').click();
    expect((await source(page).inputValue()).replace(/\s+/g, '')).toContain(sourcePattern.replace(/\s+/g, ''));
  });
}

test('inline equation commits on Enter and reopens for editing on click', async ({ page }) => {
  await insertButton(page, 'inlineEquation').click();
  const input = editor(page).locator('.math-inline input');
  await input.pressSequentially('a+b');
  await input.press('Enter');
  await expect(input).toHaveCount(0);
  await expect(source(page)).toHaveValue(literal('$a+b$'));

  await editor(page).locator('.math-inline').click();
  await expect(input).toHaveValue('a+b');
  await input.fill('a-b');
  await input.press('Enter');
  await expect(source(page)).toHaveValue(literal('$a-b$'));
  await expect(source(page)).not.toHaveValue(literal('$a+b$'));
});

test('inline code toggles a mark and serializes as texttt', async ({ page }) => {
  const button = insertButton(page, 'inlineCode');
  await button.click();
  await editor(page).pressSequentially('proofCode');
  await expect(editor(page).locator('code')).toHaveText('proofCode');
  await expect(source(page)).toHaveValue(literal(`${SAMPLE}\\texttt{proofCode}`));

  await selectText(page, 'Insert sample');
  await button.click();
  await expect(editor(page).locator('code').filter({ hasText: 'Insert sample' })).toBeVisible();
  await expect(source(page)).toHaveValue(literal('\\texttt{Insert sample}'));
});

test('code block edits language and code, and Tab/Shift+Tab indent inside it', async ({ page }) => {
  await insertButton(page, 'codeBlock').click();
  const block = editor(page).locator('.texure-codeblock');
  const code = block.locator('textarea.texure-code-input');
  const language = block.getByLabel('Programming language');
  await expect(code).toBeFocused();
  await expect(language).toBeVisible();
  await expect(language).toHaveValue('text');

  await code.pressSequentially('def f():');
  await code.press('Enter');
  await code.press('Tab');
  await code.pressSequentially('return 1');
  await expect(code).toHaveValue('def f():\n\treturn 1');
  await expect(code).toBeFocused();
  await expect(source(page)).toHaveValue(literal('\\begin{lstlisting}\ndef f():\n\treturn 1\n\\end{lstlisting}'));
  await expect(source(page)).toHaveValue(/\\usepackage\{listings\}/);

  await code.press('Shift+Tab');
  await expect(code).toHaveValue('def f():\nreturn 1');
  expect(await caretOf(code)).toEqual(['def f():\nreturn 1'.length, 'def f():\nreturn 1'.length]);
  await expect(source(page)).toHaveValue(literal('\\begin{lstlisting}\ndef f():\nreturn 1\n\\end{lstlisting}'));

  await code.press('Shift+Tab');
  await expect(code).toHaveValue('def f():\nreturn 1');
  await expect(code).not.toBeFocused();

  await block.hover();
  await language.selectOption('python');
  await expect(block).toHaveAttribute('data-texure-code-lang', 'python');
  await expect(source(page)).toHaveValue(literal('\\begin{lstlisting}[language=Python]\ndef f():\nreturn 1\n\\end{lstlisting}'));
  await rebuildVisual(page);
  await source(page).hover();
  await expect(language).toBeHidden();
  await expect(code).toHaveValue('def f():\nreturn 1');
  const idleHeight = await block.evaluate((el) => el.offsetHeight);
  await block.hover();
  await expect(language).toBeVisible();
  await expect(language).toHaveValue('python');
  expect(await block.evaluate((el) => el.offsetHeight)).toBe(idleHeight);
});

for (const key of ['Backspace', 'Delete']) {
  test(`code block: ${key} removes an empty block and leaves both paragraphs editable`, async ({ page }) => {
    await seed(page, `${SAMPLE}\n\nTail`);
    await caretAfter(page, SAMPLE);
    await insertButton(page, 'codeBlock').click();
    const code = editor(page).locator('.texure-code-input');
    await expect(code).toBeFocused();
    await code.pressSequentially('x');
    await code.press('ControlOrMeta+a');
    await code.press(key);
    await expect(code).toBeFocused();
    await expect(code).toHaveValue('');
    await code.press(key);
    await expect(code).toHaveCount(0);
    await expect(editor(page)).toBeFocused();
    await expect(source(page)).not.toHaveValue(/\\begin\{lstlisting\}/);
    await page.keyboard.type('New text');
    await rebuildVisual(page);
    await expect(editor(page)).toContainText(SAMPLE);
    await expect(editor(page)).toContainText('New text');
    await expect(editor(page)).toContainText('Tail');
  });

  test(`code block: ${key} from adjacent prose removes only that block, including across undo and redo`, async ({ page }) => {
    const listing = (code) => `\\begin{lstlisting}[language=Python]\n${code}\n\\end{lstlisting}`;
    await seed(page, [SAMPLE, listing('first'), 'Middle', listing('last'), 'Tail'].join('\n\n'));
    await selectText(page, 'Middle');
    await page.evaluate((key) => {
      const selection = window.getSelection();
      if (key === 'Backspace') selection.collapseToStart();
      else selection.collapseToEnd();
    }, key);
    await page.keyboard.press(key);
    const kept = key === 'Backspace' ? 'last' : 'first';
    const removed = key === 'Backspace' ? 'first' : 'last';
    const code = editor(page).locator('.texure-code-input');
    await expect(code).toHaveCount(1);
    await expect(code).toHaveValue(kept);
    await expect(source(page)).not.toHaveValue(literal(listing(removed)));
    await page.keyboard.press('ControlOrMeta+z');
    await expect(code).toHaveCount(2);
    await expect(code.first()).toHaveValue('first');
    await expect(code.last()).toHaveValue('last');
    await page.keyboard.press('ControlOrMeta+Shift+z');
    await rebuildVisual(page);
    await expect(code).toHaveCount(1);
    await expect(code).toHaveValue(kept);
    await expect(editor(page).locator('p')).toHaveText([SAMPLE, 'Middle', 'Tail']);
  });
}

test('code block: Escape selects a nonempty block for keyboard deletion', async ({ page }) => {
  const listing = '\\begin{lstlisting}\nkeep this line\n\\end{lstlisting}';
  await seed(page, `${SAMPLE}\n\n${listing}`);
  const block = editor(page).locator('.texure-codeblock');
  const code = block.locator('textarea');
  await code.focus();
  await code.evaluate((el) => el.setSelectionRange(0, 0));
  await code.press('Backspace');
  await code.evaluate((el) => el.setSelectionRange(el.value.length, el.value.length));
  await code.press('Delete');
  await expect(code).toHaveValue('keep this line');
  await code.press('Escape');
  await expect(block).toBeFocused();
  await page.keyboard.press('Enter');
  await expect(code).toBeFocused();
  await code.press('Escape');
  await page.keyboard.press('Delete');
  await expect(block).toHaveCount(0);
  await expect(source(page)).not.toHaveValue(literal(listing));
  await expect(editor(page)).toContainText(SAMPLE);
  await page.keyboard.press('ControlOrMeta+z');
  await expect(block).toBeFocused();
  await expect(code).toHaveValue('keep this line');
});

test('code block horizontal arrows cross both paragraph boundaries without adding undo steps', async ({ page }) => {
  const text = 'first\nsecond';
  await seed(page, `${SAMPLE}\n\n\\begin{lstlisting}\n${text}\n\\end{lstlisting}\n\nTail`);
  const code = editor(page).locator('.texure-code-input');
  await expect(code).toHaveValue(text);
  const original = await source(page).inputValue();
  await caretAfter(page, SAMPLE);
  await page.keyboard.press('ArrowRight');
  await expect(code).toBeFocused();
  expect(await caretOf(code)).toEqual([0, 0]);
  await page.keyboard.press('Shift+ArrowLeft');
  await expect(code).toBeFocused();
  await page.keyboard.press('ArrowLeft');
  await expect(editor(page)).toBeFocused();
  await page.keyboard.type('!');
  await expect(editor(page).locator('p').first()).toHaveText(SAMPLE + '!');
  await page.keyboard.press('ArrowRight');
  await expect(code).toBeFocused();
  await page.keyboard.press('ControlOrMeta+z');
  await expect(source(page)).toHaveValue(original);

  await selectText(page, 'Tail');
  await page.evaluate(() => getSelection().collapseToStart());
  await page.keyboard.press('ArrowLeft');
  await expect(code).toBeFocused();
  expect(await caretOf(code)).toEqual([text.length, text.length]);
  await page.keyboard.press('ArrowRight');
  await expect(editor(page)).toBeFocused();
  await expect(source(page)).toHaveValue(original);
  await page.keyboard.type('!');
  await expect(editor(page).locator('p').last()).toHaveText('!Tail');
  await expect(code).toHaveValue(text);
});

test('code block vertical arrows cross on the edge row and navigate wrapped prose and multiline code', async ({ page }) => {
  const before = SAMPLE + ' top ' + 'word '.repeat(75) + 'uppermarker';
  const after = 'lowermarker ' + 'word '.repeat(75) + 'last row';
  const lines = ['0123456789'.repeat(9), 'middle code line', 'x'];
  const text = lines.join('\n');
  await seed(page, `${before}\n\n\\begin{lstlisting}\n${text}\n\\end{lstlisting}\n\n${after}`);
  const code = editor(page).locator('.texure-code-input');
  await expect(code).toHaveValue(text);
  const original = await source(page).inputValue();
  const paragraphs = editor(page).locator('p');
  for (const p of await paragraphs.all()) {
    expect(await p.evaluate((el) => {
      const range = document.createRange();
      range.selectNodeContents(el);
      return range.getClientRects().length;
    })).toBeGreaterThan(2);
  }
  const caretIn = (p) => p.evaluate((el) => el.contains(getSelection().focusNode));
  const codeLine = () => code.evaluate((el) => el.value.slice(0, el.selectionStart).split('\n').length);
  await caretAfter(page, SAMPLE);
  await page.keyboard.press('ArrowDown');
  await expect(editor(page)).toBeFocused();
  expect(await caretIn(paragraphs.first())).toBe(true);
  await caretAfter(page, 'upper');
  const fromX = await page.evaluate(() => getSelection().getRangeAt(0).getBoundingClientRect().x);
  await page.keyboard.press('ArrowDown');
  await expect(code).toBeFocused();
  expect(await codeLine()).toBe(1);
  const column = await code.evaluate((el, x) => {
    const bounds = el.getBoundingClientRect();
    const style = getComputedStyle(el);
    const ctx = document.createElement('canvas').getContext('2d');
    ctx.font = `${style.fontSize} ${style.fontFamily}`;
    const advance = ctx.measureText('0').width * bounds.width / el.offsetWidth;
    return Math.round((x - bounds.left) / advance);
  }, fromX);
  expect(column).toBeGreaterThan(0);
  expect(column).toBeLessThan(lines[0].length);
  expect(await caretOf(code)).toEqual([column, column]);
  await page.keyboard.press('ArrowDown');
  await expect(code).toBeFocused();
  expect(await codeLine()).toBe(2);
  await page.keyboard.press('ArrowDown');
  expect(await codeLine()).toBe(3);
  await page.keyboard.press('ArrowDown');
  await expect(editor(page)).toBeFocused();
  expect(await caretIn(paragraphs.last())).toBe(true);
  await page.keyboard.press('ArrowUp');
  await expect(code).toBeFocused();
  expect(await codeLine()).toBe(3);
  await caretAfter(page, 'last row');
  await page.keyboard.press('ArrowUp');
  await expect(editor(page)).toBeFocused();
  expect(await caretIn(paragraphs.last())).toBe(true);
  await caretAfter(page, 'lower');
  await page.keyboard.press('ArrowUp');
  await expect(code).toBeFocused();
  expect(await codeLine()).toBe(3);
  expect(await caretOf(code)).toEqual([text.length, text.length]);
  await page.keyboard.press('ArrowUp');
  expect(await codeLine()).toBe(2);
  await page.keyboard.press('ArrowUp');
  expect(await codeLine()).toBe(1);
  await page.keyboard.press('ArrowUp');
  await expect(editor(page)).toBeFocused();
  expect(await caretIn(paragraphs.first())).toBe(true);
  await page.keyboard.press('ArrowDown');
  await expect(code).toBeFocused();
  expect(await codeLine()).toBe(1);
  await expect(source(page)).toHaveValue(original);
});

test('code block arrows travel directly between two consecutive listings', async ({ page }) => {
  await seed(page, `${SAMPLE}\n\n\\begin{lstlisting}\nfirst\n\\end{lstlisting}\n\n\\begin{lstlisting}\na\nbc\n\\end{lstlisting}`);
  const code = editor(page).locator('.texure-code-input');
  await expect(code).toHaveCount(2);
  const original = await source(page).inputValue();
  const first = code.first();
  const second = code.last();
  await first.focus();
  await first.evaluate((el) => el.setSelectionRange(el.value.length, el.value.length));
  for (const [forward, backward, intoSecond, backToFirst] of [
    ['ArrowRight', 'ArrowLeft', 0, 5],
    ['ArrowDown', 'ArrowUp', 1, 1],
  ]) {
    await page.keyboard.press(forward);
    await expect(second).toBeFocused();
    expect(await caretOf(second)).toEqual([intoSecond, intoSecond]);
    await page.keyboard.press(backward);
    await expect(first).toBeFocused();
    expect(await caretOf(first)).toEqual([backToFirst, backToFirst]);
  }
  await expect(source(page)).toHaveValue(original);
});

test('code block keeps the first focused textarea when a source edit rebuilds the visual editor', async ({ page }) => {
  const monitor = await editor(page).evaluateHandle((root) => {
    const focusedAfterPaint = new Promise((resolve) => {
      const observer = new MutationObserver(() => {
        const field = root.querySelector('.texure-code-input');
        if (!field) return;
        observer.disconnect();
        field.focus();
        field.setSelectionRange(1, 1);
        requestAnimationFrame(() => requestAnimationFrame(() => resolve(document.activeElement === field)));
      });
      observer.observe(root, { childList: true });
    });
    return { focusedAfterPaint };
  });
  await seed(page, `${SAMPLE}\n\n\\begin{lstlisting}\nabc\n\\end{lstlisting}`);
  expect(await monitor.evaluate((state) => state.focusedAfterPaint)).toBe(true);
  await page.keyboard.press('Delete');
  await expect(editor(page).locator('.texure-code-input')).toHaveValue('ac');
  await expect(source(page)).toHaveValue(literal('\\begin{lstlisting}\nac\n\\end{lstlisting}'));
});

test('code block: fuzzes typing and deletion against a plain-text model', async ({ page }) => {
  test.setTimeout(90_000);
  const edit = fc.record({
    key: fc.constantFrom('Backspace', 'Delete', 'insert'),
    a: fc.nat(64), b: fc.nat(64), range: fc.boolean(),
    text: fc.constantFrom('x', '\n', '  ', '&<>', '\\alpha'),
  });
  const cases = fc.sample(fc.array(edit, { minLength: 5, maxLength: 10 }), { seed: 20261222, numRuns: 20 });
  const code = editor(page).locator('.texure-code-input');
  const listing = (body) => `\\begin{lstlisting}\n${body}\n\\end{lstlisting}`;
  for (const [i, edits] of cases.entries()) {
    let value = `\nif (${i})\n\n\n  x\n`;
    await seed(page, `${SAMPLE}\n\n${listing(value)}\n\nTail`);
    await expect(code).toHaveValue(value);
    for (const { key, a, b, range, text } of edits) {
      let start = a % (value.length + 1);
      let end = range ? b % (value.length + 1) : start;
      [start, end] = [Math.min(start, end), Math.max(start, end)];
      await code.evaluate((el, [from, to]) => { el.focus(); el.setSelectionRange(from, to); }, [start, end]);
      if (key === 'insert') await page.keyboard.insertText(text);
      else await page.keyboard.press(key);
      if (!value && key !== 'insert') {
        await expect(code).toHaveCount(0);
        await expect(source(page)).not.toHaveValue(/\\begin\{lstlisting\}/);
        break;
      }
      if (start === end && key === 'Backspace') start = Math.max(0, start - 1);
      if (start === end && key === 'Delete') end = Math.min(value.length, end + 1);
      value = value.slice(0, start) + (key === 'insert' ? text : '') + value.slice(end);
      await expect(code).toHaveValue(value);
      await expect(source(page)).toHaveValue(literal(listing(value)));
    }
    await expect(editor(page).locator('p')).toHaveText([SAMPLE, 'Tail']);
  }
});

for (const { label, button, heading, length, selector, cssProp, cmd } of [
  { label: 'horizontal', button: 'hspace', heading: 'Insert Horizontal Space', length: '2em', selector: 'span', cssProp: 'width', cmd: '\\hspace{2em}' },
  { label: 'vertical', button: 'vspace', heading: 'Insert Vertical Space', length: '12pt', selector: 'div', cssProp: 'height', cmd: '\\vspace{12pt}' },
]) {
  test(`${label} space dialog validates, cancels and inserts`, async ({ page }) => {
    const dialog = modal(page, heading);
    const field = dialog.getByPlaceholder('e.g. 1em, 12pt, 0.5cm');
    const insert = dialog.getByRole('button', { name: 'Insert', exact: true });
    const before = await source(page).inputValue();

    await insertButton(page, button).click();
    await expect(dialog).toBeVisible();
    await expect(field).toHaveValue('1em');
    await dialog.getByRole('button', { name: 'Cancel', exact: true }).click();
    await expect(dialog).toHaveCount(0);
    await expect(source(page)).toHaveValue(before);

    await insertButton(page, button).click();
    await field.fill('   ');
    await expect(insert).toBeDisabled();
    await field.fill(length);
    await insert.click();
    await expect(dialog).toHaveCount(0);

    const marker = editor(page).locator(`${selector}[data-texure-latex]`);
    await expect(marker).toHaveAttribute('data-texure-latex', cmd);
    await expect(marker).toBeVisible();
    await expect(marker).toHaveAttribute('contenteditable', 'false');
    expect(await marker.evaluate((el, prop) => el.style[prop], cssProp)).toBe(length);
    await expect(source(page)).toHaveValue(literal(cmd));
    await expect(source(page)).toHaveValue(literal(SAMPLE));

    await rebuildVisual(page);
    await expect(editor(page).locator(`${selector}[data-texure-latex]`)).toHaveAttribute('data-texure-latex', cmd);
  });
}

test('page break inserts a newpage marker', async ({ page }) => {
  await insertButton(page, 'pageBreak').click();
  const marker = editor(page).locator('div[data-texure-latex]');
  await expect(marker).toHaveAttribute('data-texure-latex', '\\newpage');
  await expect(marker).toBeVisible();
  await expect(marker).toHaveText('\\newpage');
  await expect(source(page)).toHaveValue(/Insert sample paragraph\.\s+\\newpage/);
  await rebuildVisual(page);
  await expect(editor(page).locator('div[data-texure-latex]')).toHaveAttribute('data-texure-latex', '\\newpage');
});

test('link prompt wraps the selection, and dismiss or unsafe URLs change nothing', async ({ page }) => {
  const url = 'https://texure.invalid/docs';
  await selectText(page, 'sample');

  page.once('dialog', (dialog) => dialog.dismiss());
  await insertButton(page, 'link').click();
  await expect(editor(page).locator('a')).toHaveCount(0);

  page.once('dialog', (dialog) => dialog.accept('javascript:alert(1)'));
  await insertButton(page, 'link').click();
  await expect(editor(page).locator('a')).toHaveCount(0);
  await expect(source(page)).not.toHaveValue(/\\href/);

  await selectText(page, 'sample');
  const prompt = new Promise((resolve) => page.once('dialog', async (dialog) => {
    resolve({ type: dialog.type(), message: dialog.message(), defaultValue: dialog.defaultValue() });
    await dialog.accept(url);
  }));
  await insertButton(page, 'link').click();
  expect(await prompt).toEqual({ type: 'prompt', message: 'Enter link URL:', defaultValue: 'https://' });
  const link = editor(page).locator('a');
  await expect(link).toHaveText('sample');
  await expect(link).toHaveAttribute('href', url);
  await expect(source(page)).toHaveValue(literal(`Insert \\href{${url}}{sample} paragraph.`));
  await expect(source(page)).toHaveValue(/\\usepackage\{hyperref\}/);
});

test('image dialog inserts a local synthetic file', async ({ page }) => {
  const dialog = modal(page, 'Insert Image');
  await insertButton(page, 'image').click();
  await expect(dialog).toBeVisible();
  await dialog.getByRole('button', { name: 'Close' }).click();
  await expect(dialog).toHaveCount(0);

  await insertButton(page, 'image').click();
  const chooser = page.waitForEvent('filechooser');
  await dialog.getByRole('button', { name: 'Choose image file(s)' }).click();
  const fileChooser = await chooser;
  expect(fileChooser.isMultiple()).toBe(true);
  await fileChooser.setFiles(syntheticPng);
  await expect(dialog).toHaveCount(0);

  const img = editor(page).locator('img[data-texure-image-id]');
  await expect(img).toHaveAttribute('alt', syntheticPng.name);
  await expect(img).toHaveAttribute('src', /^blob:/);
  await expect.poll(() => img.evaluate((el) => el.complete && el.naturalWidth)).toBe(1);
  const id = await img.getAttribute('data-texure-image-id');
  await expect(source(page)).toHaveValue(literal(`\\includegraphics[width=\\linewidth]{texure-image:${id}}`));
  await expect(source(page)).toHaveValue(/\\usepackage\{graphicx\}/);
});

test('image dialog inserts a pasted data URL', async ({ page }) => {
  const dataUrl = `data:image/png;base64,${syntheticPng.buffer.toString('base64')}`;
  const dialog = modal(page, 'Insert Image');
  await insertButton(page, 'image').click();
  const insert = dialog.getByRole('button', { name: 'Insert', exact: true });
  await expect(insert).toBeDisabled();
  await dialog.getByPlaceholder('Paste image URL (https://...)').fill(dataUrl);
  await insert.click();
  await expect(dialog).toHaveCount(0);
  const img = editor(page).locator('img');
  await expect(img).toHaveAttribute('src', dataUrl);
  await expect(source(page)).toHaveValue(literal(`{${dataUrl}}`));
});

// Keep expected TeX separate from the palette's button configuration.
const palette = {
  Structures: {
    Superscript: '^{}', Subscript: '_{}', Fraction: '\\frac{}{}', Radical: '\\sqrt{}',
    Summation: '\\sum_{}^{}', Integral: '\\int_{}^{}', Limit: '\\lim_{ \\to }',
    Parens: '\\left(  \\right)', Brackets: '\\left[  \\right]',
  },
  'Multi dimension': {
    Vector: '\\vec{}',
    'Matrix [ ]': '\\begin{bmatrix} {} & {} \\\\ {} & {} \\end{bmatrix}',
    'Matrix ( )': '\\begin{pmatrix} {} & {} \\\\ {} & {} \\end{pmatrix}',
    'Piecewise Func': '\\begin{cases} {} & {} \\\\ {} & {} \\end{cases}',
    Determinant: '\\begin{vmatrix} {} & {} \\\\ {} & {} \\end{vmatrix}',
  },
  Greek: { α: '\\alpha', β: '\\beta', γ: '\\gamma', δ: '\\delta', ε: '\\epsilon', θ: '\\theta', λ: '\\lambda', μ: '\\mu', π: '\\pi', σ: '\\sigma', τ: '\\tau', φ: '\\phi', ω: '\\omega', Δ: '\\Delta', Ω: '\\Omega' },
  Operators: { '+': '+', '-': '-', '×': '\\times', '÷': '\\div', '±': '\\pm', '∑': '\\sum', '∫': '\\int', '∂': '\\partial', '√': '\\sqrt{}', '∞': '\\infty', lim: '\\lim', '·': '\\cdot' },
  Relations: { '=': '=', '≠': '\\neq', '≈': '\\approx', '<': '<', '>': '>', '≤': '\\leq', '≥': '\\geq', '∈': '\\in', '⊂': '\\subset' },
  Arrows: { '→': '\\rightarrow', '←': '\\leftarrow', '⇒': '\\Rightarrow', '⇔': '\\Leftrightarrow' },
};

for (const [mode, insert, math, field, wrap] of [
  ['inline', 'inlineEquation', '.math-inline', '.math-inline input', (cmd) => `$${cmd}$`],
  ['display', 'displayEquation', '.math-block', '.math-block textarea', (cmd) => `\\[\n${cmd}\n\\]`],
]) {
  for (const [group, symbols] of Object.entries(palette)) {
    test(`${mode} equation palette ${group} symbols insert at the caret`, async ({ page }) => {
      await insertButton(page, insert).click();
      const input = editor(page).locator(field);
      await expect(input).toBeFocused();
      const panel = equationPanel(page);
      await expect(panel).toBeVisible();
      const groupSelect = panel.getByLabel('Group');
      await expect(groupSelect.getByRole('option')).toHaveText(Object.keys(palette));
      if (group !== 'Structures') {
        await groupSelect.selectOption({ label: group });
        await expect(input).toHaveCount(1);
        await expect(input).toBeFocused();
      }
      await expect(panel.getByRole('button')).toHaveCount(Object.keys(symbols).length);

      for (const [label, cmd] of Object.entries(symbols)) {
        const template = group === 'Structures' || group === 'Multi dimension';
        const title = template ? label : cmd;
        const symbol = panel.getByRole('button', { name: title, exact: true });
        if (!template) await expect(symbol).toContainText(label);
        await input.fill('');
        await symbol.click();
        await expect(input, title).toHaveValue(cmd);
        await expect(source(page), title).toHaveValue(literal(wrap(cmd)));
        await expect(input).toBeFocused();
        const brace = cmd.indexOf('{}');
        const caret = brace === -1 ? cmd.length : brace + 1;
        expect(await caretOf(input), title).toEqual([caret, caret]);
      }

      const last = Object.values(symbols).at(-1);
      await editor(page).locator('button[title="Confirm equation"]').click();
      await expect(editor(page).locator(math + ' .katex')).toBeVisible();
      await expect(source(page)).toHaveValue(literal(wrap(last)));
    });
  }
}

test('switching the palette group keeps the equation in edit mode', async ({ page }) => {
  await insertButton(page, 'inlineEquation').click();
  const input = editor(page).locator('.math-inline input');
  await input.pressSequentially('x');
  await equationPanel(page).getByLabel('Group').selectOption('greek');
  await expect(input).toHaveCount(1);
  await equationPanel(page).getByRole('button', { name: '\\alpha', exact: true }).click();
  await expect(input).toHaveValue('x\\alpha');
  await expect(editor(page).locator('.math-inline')).toHaveCount(1);
  await equationPanel(page).getByLabel('Group').selectOption('operators');
  await expect(input).toBeFocused();
  const prose = editor(page).locator('p').filter({ hasText: SAMPLE });
  await prose.click({ position: { x: 5, y: 5 } });
  await expect(input).toHaveCount(0);
  await expect(editor(page).locator('.math-inline .katex')).toBeVisible();
  await expect(page.locator('body > div[style*="position: fixed"] .katex')).toHaveCount(0);
});

test('confirming an equation closes the Equation tab and Insert adds a separate new equation', async ({ page }) => {
  await insertButton(page, 'inlineEquation').click();
  const input = editor(page).locator('.math-inline input');
  await input.pressSequentially('y');
  await expect(equationPanel(page)).toBeVisible();
  await editor(page).locator('button[title="Confirm equation"]').click();
  await expect(input).toHaveCount(0);
  await expect(page.getByRole('tab', { name: 'Equation', exact: true })).toHaveCount(0);
  await expect(equationPanel(page)).toHaveCount(0);
  await expect(editor(page).locator('.math-inline')).toHaveAttribute('data-latex', 'y');

  await insertButton(page, 'inlineEquation').click();
  await expect(editor(page).locator('.math-inline')).toHaveCount(2);
  await expect(input).toBeFocused();
  await expect(equationPanel(page)).toBeVisible();
  await input.pressSequentially('z');
  await input.press('Enter');
  await expect(input).toHaveCount(0);
  await expect(page.getByRole('tab', { name: 'Equation', exact: true })).toHaveCount(0);
  // The new equation goes where the caret is, so only the set is fixed.
  const latex = await editor(page).locator('.math-inline').evaluateAll((els) => els.map((el) => el.getAttribute('data-latex')).sort());
  expect(latex).toEqual(['y', 'z']);
  await expect(source(page)).toHaveValue(literal('$y$'));
  await expect(source(page)).toHaveValue(literal('$z$'));
});
