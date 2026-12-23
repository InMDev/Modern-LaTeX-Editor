import { test, expect } from '@playwright/test';
import { writeFile } from 'node:fs/promises';
import { blockExternalRequests } from '../../support/documentJourney.js';

const doc = (body) => `\\documentclass{article}\n\\begin{document}\n${body}\n\\end{document}`;
const editor = (page) => page.locator('.latex-render-visual-editor');
const source = (page) => page.getByRole('textbox', { name: 'LaTeX source' });
const button = (page, name) => page.getByRole('button', { name, exact: true });
const literal = (text) => new RegExp(text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'));

async function seed(page) {
  await source(page).fill(doc('Format sample\n\nLeave this alone.'));
  await expect(editor(page)).toContainText('Format sample');
}

const lineEnd = process.platform === 'darwin' ? 'Meta+ArrowRight' : 'End';
const lineStart = process.platform === 'darwin' ? 'Meta+ArrowLeft' : 'Home';

async function caretAtEnd(page, text) {
  await editor(page).getByText(text, { exact: true }).click();
  await page.keyboard.press(lineEnd);
}

async function selectBackwards(page, text, count) {
  await caretAtEnd(page, text);
  for (let i = 0; i < count; i += 1) await page.keyboard.press('Shift+ArrowLeft');
}

async function rebuildVisual(page) {
  await button(page, 'Source').click();
  await expect(editor(page)).toHaveCount(0);
  await button(page, 'Split').click();
  await expect(editor(page)).toBeVisible();
}

async function expectRoundTrip(page, check) {
  await check();
  const saved = await source(page).inputValue();
  await rebuildVisual(page);
  await check();
  await expect(source(page)).toHaveValue(saved);
}

async function chooseHeading(page, label) {
  await button(page, 'Heading Styles').click();
  await page.getByRole('menuitem', { name: new RegExp(`^${label} `) }).click();
}

const marked = (page, css, value, text) => expect.poll(() => editor(page).evaluate((root, [prop, want, needle]) => {
  const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
  const styled = [];
  while (walker.nextNode()) {
    const node = walker.currentNode;
    if (!node.data.trim()) continue;
    const style = getComputedStyle(node.parentElement)[prop];
    if (String(style).includes(want)) styled.push(node.data.replace(/\u00a0/g, ' '));
  }
  return styled.join('').includes(needle) ? styled.join('|') : `missing in ${styled.join('|')}`;
}, [css, value, text])).not.toMatch(/^missing/);

const plain = (page, css, value, text) => editor(page).evaluate((root, [prop, want, needle]) => {
  const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
  while (walker.nextNode()) {
    const node = walker.currentNode;
    if (node.data.replace(/\u00a0/g, ' ').includes(needle)) return !String(getComputedStyle(node.parentElement)[prop]).includes(want);
  }
  return null;
}, [css, value, text]);

const blockedRequests = new WeakMap();
test.use({ viewport: { width: 1920, height: 900 } });
test.beforeEach(async ({ page, context, baseURL }, testInfo) => {
  blockedRequests.set(page, await blockExternalRequests(page, context, baseURL));
  await page.goto(new URL('?mode=document', baseURL).href);
  await expect(page).toHaveTitle('Modern LaTex');
  await expect(button(page, 'File menu')).toBeVisible();
  await expect(button(page, 'Split')).toBeVisible();
  await expect(source(page)).toHaveValue(/Rich Text and Math Demo/);
  await expect(editor(page)).toBeVisible();
  await seed(page);
});
test.afterEach(async ({ page }, testInfo) => {
  await page.screenshot({ path: testInfo.outputPath('after.png'), fullPage: true });
  const body = Buffer.from(JSON.stringify(blockedRequests.get(page) || [], null, 2));
  await testInfo.attach('blocked-requests', { body, contentType: 'application/json' });
  await writeFile(testInfo.outputPath('blocked-requests.json'), body);
});

const inline = [
  ['Bold', 'textbf', 'fontWeight', '700'],
  ['Italic', 'textit', 'fontStyle', 'italic'],
  ['Underline', 'underline', 'textDecorationLine', 'underline'],
  ['Inline Code', 'texttt', 'fontFamily', 'monospace'],
];

for (const [name, command, css, value] of inline) {
  test(`${name} at a collapsed caret formats only the text typed next, then toggles off`, async ({ page }, testInfo) => {
    await caretAtEnd(page, 'Format sample');
    await page.keyboard.type(' ');
    await button(page, name).click();
    await page.keyboard.type('markedword');
    await page.screenshot({ path: testInfo.outputPath('typed-marked.png') });
    await button(page, name).click();
    await page.keyboard.type(' tail');
    await expect(source(page)).toHaveValue(literal(`Format sample \\${command}{markedword} tail`));
    await expect(source(page)).toHaveValue(literal('Leave this alone.'));
    await expectRoundTrip(page, async () => {
      await marked(page, css, value, 'markedword');
      expect(await plain(page, css, value, ' tail')).toBe(true);
      expect(await plain(page, css, value, 'Format sample')).toBe(true);
    });
  });

  test(`${name} on a keyboard selection formats exactly the selection and typing at its end continues the format`, async ({ page }) => {
    await selectBackwards(page, 'Format sample', 'sample'.length);
    await button(page, name).click();
    await expect(source(page)).toHaveValue(literal(`Format \\${command}{sample}`));
    await page.keyboard.press('ArrowRight');
    await page.keyboard.type('X');
    await expect(source(page)).toHaveValue(literal(`Format \\${command}{sampleX}`));
    await expectRoundTrip(page, async () => {
      await marked(page, css, value, 'sampleX');
      expect(await plain(page, css, value, 'Format ')).toBe(true);
    });
  });
}

for (const [label, tag, command] of [['Heading 2', 'h2', 'subsection'], ['Heading 3', 'h3', 'subsubsection']]) {
  test(`${label} on a new empty line applies to the heading typed next and Enter returns to a normal paragraph`, async ({ page }) => {
    await caretAtEnd(page, 'Format sample');
    await page.keyboard.press('Enter');
    await chooseHeading(page, label);
    await page.keyboard.type('Typed heading');
    await page.keyboard.press('Enter');
    await page.keyboard.type('Body after heading');
    await expect(source(page)).toHaveValue(literal(`\\${command}{Typed heading}`));
    await expect(source(page)).toHaveValue(new RegExp(`\\\\${command}\\{Typed heading\\}\\n\\s*Body after heading`));
    await expectRoundTrip(page, async () => {
      await expect(editor(page).locator(tag)).toHaveText('Typed heading');
      await expect(editor(page).locator('p').filter({ hasText: 'Body after heading' })).toHaveCount(1);
      await expect(editor(page).locator('p').filter({ hasText: /^Format sample$/ })).toHaveCount(1);
    });
  });
}

test('Heading 2 with the caret inside existing text converts that paragraph only', async ({ page }) => {
  await editor(page).getByText('Format sample', { exact: true }).click();
  await page.keyboard.press(lineStart);
  await page.keyboard.press('ArrowRight');
  await chooseHeading(page, 'Heading 2');
  await page.keyboard.type('Z');
  await expect(source(page)).toHaveValue(literal('\\subsection{FZormat sample}'));
  await expectRoundTrip(page, async () => {
    await expect(editor(page).locator('h2')).toHaveText('FZormat sample');
    await expect(editor(page).getByText('Leave this alone.', { exact: true })).toBeVisible();
  });
});

for (const [name, tag, env] of [['Bullet List', 'ul', 'itemize'], ['Numbered List', 'ol', 'enumerate']]) {
  test(`${name} on a new empty line puts each typed line in its own item`, async ({ page }) => {
    await caretAtEnd(page, 'Format sample');
    await page.keyboard.press('Enter');
    await button(page, name).click();
    await page.keyboard.type('first item');
    await page.keyboard.press('Enter');
    await page.keyboard.type('second item');
    await expect(source(page)).toHaveValue(literal(`\\begin{${env}}\n  \\item first item\n  \\item second item\n\\end{${env}}`));
    await expectRoundTrip(page, async () => {
      await expect(editor(page).locator(`${tag} > li`)).toHaveText(['first item', 'second item']);
      await expect(editor(page).locator('p').filter({ hasText: /^Format sample$/ })).toHaveCount(1);
    });
  });

  test(`${name} with a collapsed caret in existing text lists that paragraph and keeps typing in the item`, async ({ page }) => {
    await caretAtEnd(page, 'Format sample');
    await button(page, name).click();
    await page.keyboard.type(' more');
    await expect(source(page)).toHaveValue(literal(`\\begin{${env}}\n  \\item Format sample more\n\\end{${env}}`));
    await expectRoundTrip(page, async () => {
      await expect(editor(page).locator(`${tag} > li`)).toHaveText(['Format sample more']);
      await expect(editor(page).getByText('Leave this alone.', { exact: true })).toBeVisible();
    });
  });
}

for (const [name, mode, env] of [['Align Center', 'center', 'center'], ['Align Right', 'right', 'flushright']]) {
  test(`${name} on a new empty line aligns the text typed next and leaves other paragraphs`, async ({ page }) => {
    await caretAtEnd(page, 'Format sample');
    await page.keyboard.press('Enter');
    await button(page, name).click();
    await page.keyboard.type('Aligned typed line');
    await expect(source(page)).toHaveValue(literal(`\\begin{${env}}\nAligned typed line\n\\end{${env}}`));
    await expect(source(page)).not.toHaveValue(literal(`\\begin{${env}}\nFormat sample`));
    await expectRoundTrip(page, async () => {
      await expect(editor(page).getByText('Aligned typed line', { exact: true })).toHaveCSS('text-align', mode);
      await expect(editor(page).getByText('Format sample', { exact: true })).not.toHaveCSS('text-align', mode);
      await expect(editor(page).getByText('Leave this alone.', { exact: true })).not.toHaveCSS('text-align', mode);
    });
  });

  test(`${name} with a collapsed caret in existing text aligns that paragraph and typing stays in it`, async ({ page }) => {
    await caretAtEnd(page, 'Format sample');
    await button(page, name).click();
    await page.keyboard.type(' more');
    await expect(source(page)).toHaveValue(literal(`\\begin{${env}}\nFormat sample more\n\\end{${env}}`));
    await expectRoundTrip(page, async () => {
      await expect(editor(page).getByText('Format sample more', { exact: true })).toHaveCSS('text-align', mode);
      await expect(editor(page).getByText('Leave this alone.', { exact: true })).not.toHaveCSS('text-align', mode);
    });
  });
}

const listCases = [
  ['the start of a paragraph', 'Format sample', [lineStart], 'Start ', 'Start Format sample'],
  ['the middle of a paragraph', 'Format sample', [lineStart, ...Array('Format '.length).fill('ArrowRight')], 'mid ', 'Format mid sample'],
  ['the end of a paragraph before another paragraph', 'Format sample', [lineEnd], ' end', 'Format sample end'],
];

for (const [where, text, keys, typed, expected] of listCases) {
  test(`Bullet List keeps a caret at ${where} in that block`, async ({ page }) => {
    await editor(page).getByText(text, { exact: true }).click();
    for (const key of keys) await page.keyboard.press(key);
    await button(page, 'Bullet List').click();
    await page.keyboard.type(typed);
    await expect(source(page)).toHaveValue(literal(`\\begin{itemize}\n  \\item ${expected}\n\\end{itemize}\n\nLeave this alone.`));
  });
}

test('Bullet List keeps the caret after inline math and inline code in the same paragraph', async ({ page }) => {
  await source(page).fill(doc('Mass $m$ and \\texttt{code} end\n\nLeave this alone.'));
  await expect(editor(page).locator('.math-inline .katex')).toBeVisible();
  await editor(page).locator('p').filter({ hasText: 'Mass' }).click({ position: { x: 2, y: 5 } });
  await page.keyboard.press(lineEnd);
  await button(page, 'Bullet List').click();
  await page.keyboard.type(' more');
  await expect(source(page)).toHaveValue(literal('\\item Mass $m$ and \\texttt{code} end more'));
  await expect(source(page)).toHaveValue(literal('Leave this alone.'));
});

test('Bullet List keeps a backward selection, so typing replaces it inside the item', async ({ page }) => {
  await selectBackwards(page, 'Format sample', 'sample'.length);
  await button(page, 'Bullet List').click();
  expect(await page.evaluate(() => getSelection().toString())).toBe('sample');
  await page.keyboard.type('swap');
  await expect(source(page)).toHaveValue(literal('\\begin{itemize}\n  \\item Format swap\n\\end{itemize}'));
});

test('Bullet List toggled off and on again keeps the caret, and Undo/Redo restore the list', async ({ page }) => {
  await caretAtEnd(page, 'Format sample');
  await button(page, 'Bullet List').click();
  await expect(editor(page).locator('ul > li')).toHaveText(['Format sample']);
  await button(page, 'Bullet List').click();
  await expect(editor(page).locator('ul')).toHaveCount(0);
  await page.keyboard.type('A');
  await button(page, 'Bullet List').click();
  await page.keyboard.type('B');
  await expect(source(page)).toHaveValue(literal('\\begin{itemize}\n  \\item Format sampleAB\n\\end{itemize}'));
  await button(page, 'Undo').click();
  await expect(source(page)).toHaveValue(literal('\\item Format sampleA\n'));
  await button(page, 'Undo').click();
  await expect(source(page)).not.toHaveValue(/\\begin\{itemize\}/);
  await expect(source(page)).toHaveValue(literal('Format sampleA'));
  await button(page, 'Redo').click();
  await expect(source(page)).toHaveValue(literal('\\item Format sampleA\n'));
});

test('Inline Code on a backward keyboard selection keeps the code selected and typing at its end stays in it', async ({ page }) => {
  await selectBackwards(page, 'Format sample', 'sample'.length);
  await button(page, 'Inline Code').click();
  expect(await page.evaluate(() => getSelection().toString())).toBe('sample');
  await page.keyboard.press('ArrowRight');
  await page.keyboard.type('Y');
  await expect(source(page)).toHaveValue(literal('Format \\texttt{sampleY}'));
  await expect(source(page)).toHaveValue(literal('\n\nLeave this alone.'));
});

test('Bullet List leaves no selection marks in the source and one Undo restores the original', async ({ page }) => {
  const original = await source(page).inputValue();
  await caretAtEnd(page, 'Format sample');
  await button(page, 'Bullet List').click();
  await expect(source(page)).toHaveValue(literal('\\begin{itemize}\n  \\item Format sample\n\\end{itemize}'));
  expect(await source(page).inputValue()).not.toContain('\u2063');
  expect(await editor(page).evaluate((root) => root.innerHTML.includes('\u2063'))).toBe(false);
  await button(page, 'Undo').click();
  await expect(source(page)).toHaveValue(original);
  await button(page, 'Redo').click();
  await expect(source(page)).toHaveValue(literal('\\begin{itemize}\n  \\item Format sample\n\\end{itemize}'));
  expect(await source(page).inputValue()).not.toContain('\u2063');
});

test('Bullet List on a selection across two paragraphs lists both and keeps the same text selected', async ({ page }) => {
  await editor(page).evaluate((root) => {
    root.focus();
    const texts = [...root.querySelectorAll('p')].map((p) => p.firstChild);
    getSelection().setBaseAndExtent(texts[0], 7, texts[1], 5);
  });
  const before = await page.evaluate(() => getSelection().toString());
  await button(page, 'Bullet List').click();
  await expect(editor(page).locator('ul > li')).toHaveText(['Format sample', 'Leave this alone.']);
  // Chromium separates two selected paragraphs with two newlines and two items with one.
  expect(await page.evaluate(() => getSelection().toString())).toBe(before.replace(/\n+/g, '\n'));
  expect(await page.evaluate(() => [getSelection().anchorOffset, getSelection().focusOffset])).toEqual([7, 5]);
  expect(await source(page).inputValue()).not.toContain('\u2063');
});

async function selectMiddleAcrossBoundaries(page, blocks, backwards) {
  await editor(page).getByText('Selected middle', { exact: true }).click();
  await editor(page).evaluate((root, [selector, reverse]) => {
    const [first, , last] = [...root.querySelectorAll(selector)].map(p => p.firstChild);
    if (reverse) getSelection().setBaseAndExtent(last, 0, first, first.length);
    else getSelection().setBaseAndExtent(first, first.length, last, 0);
  }, [blocks, backwards]);
  expect((await page.evaluate(() => getSelection().toString())).trim()).toBe('Selected middle');
}

const listBlock = (env, items) => `\\begin{${env}}\n${items.map(text => '  \\item ' + text).join('\n')}\n\\end{${env}}`;
const documentBody = async page => (await source(page).inputValue()).split('\\begin{document}')[1].split('\\end{document}')[0].trim();

for (const [label, tag, environment, backward] of [
  ['Bullet List', 'ul', 'itemize', false],
  ['Numbered List', 'ol', 'enumerate', true],
]) {
  test(`${label} leaves paragraphs touched only by the selection boundaries unchanged`, async ({ page }) => {
    await source(page).fill(doc('Keep first\n\nSelected middle\n\nKeep last'));
    await selectMiddleAcrossBoundaries(page, 'p', backward);
    await button(page, label).click();
    expect(await documentBody(page)).toBe(['Keep first', listBlock(environment, ['Selected middle']), 'Keep last'].join('\n\n'));
    await button(page, label).click();
    expect(await documentBody(page)).toBe('Keep first\n\nSelected middle\n\nKeep last');
    await button(page, label).click();
    await expectRoundTrip(page, async () => {
      await expect(editor(page).locator(tag + ' > li')).toHaveText(['Selected middle']);
      await expect(editor(page).locator('p')).toHaveText(['Keep first', 'Keep last']);
    });
  });

  test(`${label} changes only the middle item of an existing list`, async ({ page }) => {
    const original = doc(listBlock('itemize', ['Keep first', 'Selected middle', 'Keep last']));
    await source(page).fill(original);
    await selectMiddleAcrossBoundaries(page, ':scope > ul > li', backward);
    await button(page, label).click();
    const middle = tag === 'ul' ? 'Selected middle' : listBlock(environment, ['Selected middle']);
    expect(await documentBody(page)).toBe([listBlock('itemize', ['Keep first']), middle, listBlock('itemize', ['Keep last'])].join('\n\n'));
    // Immediately repeat the action on the surviving selection, then return to the first edit.
    await button(page, label).click();
    await expect(editor(page).locator(':scope > ul > li').filter({ hasText: 'Keep first' })).toHaveCount(1);
    await expect(editor(page).locator(':scope > ul > li').filter({ hasText: 'Keep last' })).toHaveCount(1);
    await expect(editor(page).locator(':scope > ol')).toHaveCount(0);
    await expect(editor(page).locator(tag === 'ul' ? ':scope > ul > li' : ':scope > p').filter({ hasText: 'Selected middle' })).toHaveCount(1);
    await button(page, 'Undo').click();
    await button(page, 'Undo').click();
    await expect(source(page)).toHaveValue(original);
    await button(page, 'Redo').click();
    await expectRoundTrip(page, async () => {
      await expect(editor(page).locator(':scope > ul > li')).toHaveText(['Keep first', 'Keep last']);
      await expect(editor(page).locator(tag === 'ul' ? ':scope > p' : ':scope > ol > li')).toHaveText(['Selected middle']);
    });
  });
}

test('removing a bullet in the middle preserves its nested numbered list and both neighbors', async ({ page }) => {
  const nested = listBlock('enumerate', ['Nested detail']);
  const original = doc(listBlock('itemize', ['Before', 'Remove this bullet\n' + nested, 'After']));
  await source(page).fill(original);
  const middle = editor(page).locator(':scope > ul > li').nth(1);
  await expect(middle).toContainText('Nested detail');
  await middle.evaluate(item => {
    item.closest('[contenteditable="true"]').focus();
    getSelection().collapse(item.firstChild, 3);
  });
  await button(page, 'Bullet List').click();
  const body = await documentBody(page);
  expect(body).toContain(nested);
  expect(body).toContain(listBlock('itemize', ['Before']));
  expect(body).toContain(listBlock('itemize', ['After']));
  expect(body).not.toContain('\\item Remove this bullet');
  await expectRoundTrip(page, async () => {
    await expect(editor(page).locator('ul > li')).toHaveText(['Before', 'After']);
    await expect(editor(page).locator('ol > li')).toHaveText(['Nested detail']);
    await expect(editor(page)).toContainText('Remove this bullet');
  });
});
