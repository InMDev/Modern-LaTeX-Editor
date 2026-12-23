import { test, expect } from '@playwright/test';
import { writeFile } from 'node:fs/promises';
import { blockExternalRequests } from '../../support/documentJourney.js';

const doc = (body) => `\\documentclass{article}\n\\begin{document}\n${body}\n\\end{document}`;
const editor = (page) => page.locator('.latex-render-visual-editor');
const source = (page) => page.getByRole('textbox', { name: 'LaTeX source' });
const button = (page, name) => page.getByRole('button', { name, exact: true });
const text = (page, value) => editor(page).getByText(value, { exact: true });
const literal = (value) => new RegExp(value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'));
const SEED = 'Format sample\n\nLeave this alone.';
// macOS Chrome maps Shift+End to the end of the document, not the line.
const LINE_START = process.platform === 'darwin' ? 'Meta+ArrowLeft' : 'Home';
const LINE_END = process.platform === 'darwin' ? 'Meta+ArrowRight' : 'End';

async function expectRibbon(page) {
  const tablist = page.getByRole('tablist', { name: 'Ribbon Tabs' });
  await expect(tablist).toBeVisible();
  await expect(tablist.getByRole('tab')).toHaveText(['Home', 'Insert', 'Layout', 'View']);
  await expect(tablist.getByRole('tab', { name: 'Home', exact: true })).toHaveAttribute('aria-selected', 'true');
  await expect(page.getByRole('tabpanel')).toHaveCount(1);
  const home = page.getByRole('tabpanel', { name: 'Home' });
  await expect(home).toBeVisible();
  for (const name of ['Bold', 'Italic', 'Bullet List', 'Align Center', 'Increase Indent']) {
    await expect(home.getByRole('button', { name, exact: true })).toBeVisible();
  }
  const box = await home.boundingBox();
  expect(box.height).toBeGreaterThan(20);
  expect(box.y).toBeGreaterThanOrEqual(0);
}

async function rebuildVisual(page) {
  await button(page, 'Source').click();
  await expect(editor(page)).toHaveCount(0);
  await button(page, 'Split').click();
  await expect(editor(page)).toBeVisible();
}

async function seed(page, body = SEED) {
  await source(page).fill(doc(body));
  await expect(text(page, 'Format sample')).toBeVisible();
}

async function caretAtEnd(page, value = 'Format sample') {
  await text(page, value).click();
  await page.keyboard.press(LINE_END);
  await expect.poll(() => page.evaluate(() => window.getSelection().isCollapsed)).toBe(true);
}

async function keyboardSelectLine(page, value = 'Format sample') {
  await text(page, value).click();
  await page.keyboard.press(LINE_START);
  await page.keyboard.press(`Shift+${LINE_END}`);
  await expect.poll(() => page.evaluate(() => window.getSelection().toString())).toBe(value);
}

async function keyboardSelectLastWord(page) {
  await caretAtEnd(page);
  for (let i = 0; i < 'sample'.length; i += 1) await page.keyboard.press('Shift+ArrowLeft');
  await expect.poll(() => page.evaluate(() => window.getSelection().toString())).toBe('sample');
}

async function finish(page, testInfo, latexPattern, visual, { untouched = 'Leave this alone.' } = {}) {
  await expectRibbon(page);
  await expect(source(page)).toHaveValue(latexPattern);
  await visual();
  const latex = await source(page).inputValue();
  await writeFile(testInfo.outputPath('saved.tex'), latex);
  await rebuildVisual(page);
  await expectRibbon(page);
  await visual();
  await expect(source(page)).toHaveValue(latex);
  if (untouched) await expect(text(page, untouched)).toHaveCSS('font-style', 'normal');
  await noOpEdit(page, latex);
  await expectRibbon(page);
  await visual();
}

async function noOpEdit(page, latex) {
  await editor(page).evaluate((root) => {
    root.focus();
    const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
    let last = null;
    while (walker.nextNode()) if (walker.currentNode.data.trim()) last = walker.currentNode;
    const range = document.createRange();
    range.setStart(last, last.data.length);
    window.getSelection().removeAllRanges();
    window.getSelection().addRange(range);
  });
  await page.keyboard.type('Q');
  await expect(source(page)).not.toHaveValue(latex);
  await page.keyboard.press('Backspace');
  await expect(source(page)).toHaveValue(latex);
}

const styleOfText = (page, value, prop) => editor(page).evaluate((root, [wanted, name]) => {
  const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
  while (walker.nextNode()) {
    if (walker.currentNode.data.includes(wanted)) return getComputedStyle(walker.currentNode.parentElement).getPropertyValue(name);
  }
  return null;
}, [value, prop]);

const blockedRequests = new WeakMap();
test.use({ viewport: { width: 1920, height: 900 } });
test.beforeEach(async ({ page, context, baseURL }) => {
  blockedRequests.set(page, await blockExternalRequests(page, context, baseURL));
  await page.goto(new URL('?mode=document', baseURL).href);
  await expect(page).toHaveTitle('Modern LaTex');
  await expect(editor(page)).toBeVisible();
  await expectRibbon(page);
});
test.afterEach(async ({ page }, testInfo) => {
  await page.screenshot({ path: testInfo.outputPath('final.png'), fullPage: true });
  await writeFile(testInfo.outputPath('blocked-requests.json'), JSON.stringify(blockedRequests.get(page) || [], null, 2));
});

const MARKS = [
  ['Bold', 'textbf', 'font-weight', '700'],
  ['Italic', 'textit', 'font-style', 'italic'],
  ['Underline', 'underline', 'text-decoration-line', 'underline'],
];
// text-decoration is not inherited, so look for it on the nearest decorated ancestor.
const markOf = (page, value, css) => text(page, value).evaluate((el, prop) => {
  for (let n = el; n && !n.classList.contains('latex-render-visual-editor'); n = n.parentElement) {
    const v = getComputedStyle(n).getPropertyValue(prop);
    if (prop !== 'text-decoration-line' || v !== 'none') return v;
  }
  return 'none';
}, css);

for (const [name, command, css, on] of MARKS) {
  test(`${name} at a collapsed caret applies to the text typed next`, async ({ page }, testInfo) => {
    await seed(page);
    await caretAtEnd(page);
    await page.keyboard.type(' ');
    await button(page, name).click();
    await expectRibbon(page);
    await page.keyboard.type('Typed');
    await finish(page, testInfo, literal(`Format sample \\${command}{Typed}`), async () => {
      expect(await markOf(page, 'Typed', css)).toBe(on);
      await expect(editor(page)).toContainText('Format sample Typed');
    });
    expect(await source(page).inputValue()).not.toMatch(literal(`\\${command}{Format`));
  });

  test(`${name} on a keyboard selection formats exactly the selected word`, async ({ page }, testInfo) => {
    await seed(page);
    await keyboardSelectLastWord(page);
    await button(page, name).click();
    await finish(page, testInfo, literal(`Format \\${command}{sample}`), async () => {
      expect(await markOf(page, 'sample', css)).toBe(on);
    });
  });
}

test('Inline Code at a collapsed caret applies to the text typed next', async ({ page }, testInfo) => {
  await seed(page);
  await caretAtEnd(page);
  await page.keyboard.type(' ');
  await button(page, 'Inline Code').click();
  await expectRibbon(page);
  await page.keyboard.type('Typed');
  await finish(page, testInfo, literal('Format sample \\texttt{Typed}'), async () => {
    await expect(editor(page).locator('.texure-inline-code')).toHaveText('Typed');
  });
});

test('Inline Code on a keyboard selection formats the selected word', async ({ page }, testInfo) => {
  await seed(page);
  await keyboardSelectLastWord(page);
  await button(page, 'Inline Code').click();
  await finish(page, testInfo, literal('Format \\texttt{sample}'), async () => {
    await expect(editor(page).locator('.texure-inline-code')).toHaveText('sample');
  });
});

for (const [choice, css, command] of [['sans', 'sans-serif', 'textsf'], ['mono', 'monospace', 'texttt']]) {
  test(`Font family ${choice} at a collapsed caret applies to the text typed next`, async ({ page }, testInfo) => {
    await seed(page);
    await caretAtEnd(page);
    await page.keyboard.type(' ');
    await page.getByRole('combobox', { name: 'Family' }).selectOption(choice);
    await expectRibbon(page);
    await page.keyboard.type('Typed');
    await finish(page, testInfo, literal(`Format sample \\${command}{Typed}`), async () => {
      await expect(text(page, 'Typed')).toHaveCSS('font-family', new RegExp(`(?:^|, )${css}$`));
      expect(await styleOfText(page, 'Format sample', 'font-family')).not.toMatch(new RegExp(`(?:^|, )${css}$`));
    });
  });

  test(`Font family ${choice} on a keyboard selection formats the selected line`, async ({ page }, testInfo) => {
    await seed(page);
    await keyboardSelectLine(page);
    await page.getByRole('combobox', { name: 'Family' }).selectOption(choice);
    await finish(page, testInfo, literal(`\\${command}{Format sample}`), async () => {
      await expect(text(page, 'Format sample')).toHaveCSS('font-family', new RegExp(`(?:^|, )${css}$`));
    });
  });
}

test('Increase font size at a collapsed caret applies to the text typed next', async ({ page }, testInfo) => {
  await seed(page);
  await caretAtEnd(page);
  await page.keyboard.type(' ');
  const size = page.getByRole('spinbutton', { name: 'Font size in pixels' });
  const shown = Number(await size.inputValue());
  const base = await styleOfText(page, 'Format sample', 'font-size');
  await button(page, 'Increase font size (1px)').click();
  await expect(size).toHaveValue(String(shown + 1));
  await expectRibbon(page);
  await page.keyboard.type('Typed');
  const pt = (shown + 1) * 0.75;
  await finish(page, testInfo, literal(`\\fontsize{${pt}pt}{${Math.round(pt * 12) / 10}pt}\\selectfont Typed`), async () => {
    await expect(text(page, 'Typed')).toHaveCSS('font-size', `${shown + 1}px`);
    expect(await styleOfText(page, 'Format sample', 'font-size')).toBe(base);
  });
  expect(await source(page).inputValue()).toMatch(/Format sample \{?\\fontsize/);
});

test('Font size typed in the box at a collapsed caret applies to the text typed next', async ({ page }, testInfo) => {
  await seed(page);
  await caretAtEnd(page);
  await page.keyboard.type(' ');
  const size = page.getByRole('spinbutton', { name: 'Font size in pixels' });
  await size.fill('24');
  await size.press('Enter');
  await expectRibbon(page);
  await page.keyboard.type('Typed');
  await finish(page, testInfo, /Format sample \{?\\fontsize\{18pt\}\{21\.6pt\}\\selectfont\s*Typed\}?/, async () => {
    await expect(text(page, 'Typed')).toHaveCSS('font-size', '24px');
  });
});

test('Font size typed in the box formats a keyboard selection', async ({ page }, testInfo) => {
  await seed(page);
  await keyboardSelectLine(page);
  const size = page.getByRole('spinbutton', { name: 'Font size in pixels' });
  await size.fill('24');
  await size.press('Enter');
  await finish(page, testInfo, /\\fontsize\{18pt\}\{21\.6pt\}\\selectfont\s*Format sample/, async () => {
    await expect(text(page, 'Format sample')).toHaveCSS('font-size', '24px');
  });
});

const sizeBox = (page) => page.getByRole('spinbutton', { name: 'Font size in pixels' });
const fontsizeCount = async (page) => ((await source(page).inputValue()).match(/\\fontsize/g) || []).length;

test('Font size Enter then a changed value and blur applies only the last size to the text typed next', async ({ page }, testInfo) => {
  await seed(page);
  await caretAtEnd(page);
  await page.keyboard.type(' ');
  await sizeBox(page).fill('24');
  await sizeBox(page).press('Enter');
  await sizeBox(page).fill('30');
  await sizeBox(page).press('Tab');
  await expect(sizeBox(page)).toHaveValue('30');
  await expect(editor(page)).toBeFocused();
  await expectRibbon(page);
  await page.keyboard.type('Typed');
  await finish(page, testInfo, literal('Format sample {\\fontsize{22.5pt}{27pt}\\selectfont Typed}'), async () => {
    await expect(text(page, 'Typed')).toHaveCSS('font-size', '30px');
  });
  expect(await fontsizeCount(page)).toBe(1);
});

test('Font size pressed Enter repeatedly then typed emits one size wrapper', async ({ page }, testInfo) => {
  await seed(page);
  await caretAtEnd(page);
  await page.keyboard.type(' ');
  await sizeBox(page).fill('24');
  for (let i = 0; i < 3; i += 1) await sizeBox(page).press('Enter');
  await expectRibbon(page);
  await page.keyboard.type('Typed');
  await finish(page, testInfo, literal('Format sample {\\fontsize{18pt}{21.6pt}\\selectfont Typed}'), async () => {
    await expect(text(page, 'Typed')).toHaveCSS('font-size', '24px');
  });
  expect(await fontsizeCount(page)).toBe(1);
});

test('Font size changed and blurred without Enter applies to the text typed next', async ({ page }, testInfo) => {
  await seed(page);
  await caretAtEnd(page);
  await page.keyboard.type(' ');
  await sizeBox(page).fill('24');
  await sizeBox(page).press('Tab');
  await expect(editor(page)).toBeFocused();
  await expectRibbon(page);
  await page.keyboard.type('Typed');
  await finish(page, testInfo, literal('Format sample {\\fontsize{18pt}{21.6pt}\\selectfont Typed}'), async () => {
    await expect(text(page, 'Typed')).toHaveCSS('font-size', '24px');
  });
  expect(await fontsizeCount(page)).toBe(1);
});

test('Font size changed and blurred without Enter formats a keyboard selection', async ({ page }, testInfo) => {
  await seed(page);
  await keyboardSelectLine(page);
  await sizeBox(page).fill('24');
  await sizeBox(page).press('Tab');
  await finish(page, testInfo, /\\fontsize\{18pt\}\{21\.6pt\}\\selectfont\s*Format sample/, async () => {
    await expect(text(page, 'Format sample')).toHaveCSS('font-size', '24px');
  });
  expect(await fontsizeCount(page)).toBe(1);
});

for (const [label, tag, command] of [['Heading 1', 'h1', 'section'], ['Heading 2', 'h2', 'subsection']]) {
  test(`${label} at a collapsed caret turns the paragraph into a heading and keeps typing in it`, async ({ page }, testInfo) => {
    await seed(page);
    await caretAtEnd(page);
    await button(page, 'Heading Styles').click();
    await page.getByRole('menuitem', { name: new RegExp(`^${label} `) }).click();
    await expectRibbon(page);
    await page.keyboard.type(' typed');
    await finish(page, testInfo, literal(`\\${command}{Format sample typed}`), async () => {
      await expect(editor(page).locator(tag)).toHaveText('Format sample typed');
      await expect(editor(page).locator('p').filter({ hasText: 'Leave this alone.' })).toBeVisible();
    });
  });

  test(`${label} on a keyboard selection turns the paragraph into a heading`, async ({ page }, testInfo) => {
    await seed(page);
    await keyboardSelectLine(page);
    await button(page, 'Heading Styles').click();
    await page.getByRole('menuitem', { name: new RegExp(`^${label} `) }).click();
    await finish(page, testInfo, literal(`\\${command}{Format sample}`), async () => {
      await expect(editor(page).locator(tag)).toHaveText('Format sample');
    });
  });
}

for (const [name, mode, env] of [['Align Center', 'center', 'center'], ['Align Right', 'right', 'flushright'], ['Align Left', 'left', 'flushleft']]) {
  test(`${name} at a collapsed caret aligns the paragraph and keeps typing in it`, async ({ page }, testInfo) => {
    await seed(page);
    await caretAtEnd(page);
    await button(page, name).click();
    await expectRibbon(page);
    await page.keyboard.type(' typed');
    await finish(page, testInfo, literal(`\\begin{${env}}\nFormat sample typed\n\\end{${env}}`), async () => {
      await expect(text(page, 'Format sample typed')).toHaveCSS('text-align', mode);
      await expect(text(page, 'Leave this alone.')).toHaveCSS('text-align', 'justify');
    });
  });

  test(`${name} on a keyboard selection aligns the paragraph`, async ({ page }, testInfo) => {
    await seed(page);
    await keyboardSelectLine(page);
    await button(page, name).click();
    await finish(page, testInfo, literal(`\\begin{${env}}\nFormat sample\n\\end{${env}}`), async () => {
      await expect(text(page, 'Format sample')).toHaveCSS('text-align', mode);
    });
  });
}

for (const [name, tag, env] of [['Bullet List', 'ul', 'itemize'], ['Numbered List', 'ol', 'enumerate']]) {
  test(`${name} at a collapsed caret makes a list item and keeps typing in it`, async ({ page }, testInfo) => {
    await seed(page);
    await caretAtEnd(page);
    await button(page, name).click();
    await expectRibbon(page);
    await page.keyboard.type(' typed');
    await finish(page, testInfo, literal(`\\begin{${env}}\n  \\item Format sample typed\n\\end{${env}}`), async () => {
      await expect(editor(page).locator(`${tag} > li`)).toHaveText('Format sample typed');
    });
  });

  test(`${name} at a collapsed caret then Enter types a second item`, async ({ page }, testInfo) => {
    await seed(page);
    await caretAtEnd(page);
    await button(page, name).click();
    await page.keyboard.press('Enter');
    await page.keyboard.type('Second item');
    await finish(page, testInfo, literal(`\\begin{${env}}\n  \\item Format sample\n  \\item Second item\n\\end{${env}}`), async () => {
      await expect(editor(page).locator(`${tag} > li`)).toHaveText(['Format sample', 'Second item']);
    });
  });

  test(`${name} on a keyboard selection makes a list item`, async ({ page }, testInfo) => {
    await seed(page);
    await keyboardSelectLine(page);
    await button(page, name).click();
    await finish(page, testInfo, literal(`\\begin{${env}}\n  \\item Format sample\n\\end{${env}}`), async () => {
      await expect(editor(page).locator(`${tag} > li`)).toHaveText('Format sample');
    });
  });
}

for (const [label, press] of [
  ['Increase Indent', (page) => button(page, 'Increase Indent').click()],
  ['Tab', (page) => page.keyboard.press('Tab')],
]) {
  test(`${label} at a collapsed caret indents the paragraph and keeps typing in it`, async ({ page }, testInfo) => {
    await seed(page);
    await caretAtEnd(page);
    await press(page);
    await expectRibbon(page);
    await page.keyboard.type(' typed');
    await finish(page, testInfo, literal('{\\leftskip=18pt\\relax\nFormat sample typed\n\\par}'), async () => {
      await expect(text(page, 'Format sample typed')).toHaveCSS('margin-left', '24px');
      await expect(text(page, 'Leave this alone.')).toHaveCSS('margin-left', '0px');
    });
  });

  test(`${label} on a keyboard selection indents the paragraph`, async ({ page }, testInfo) => {
    await seed(page);
    await keyboardSelectLine(page);
    await press(page);
    await finish(page, testInfo, literal('{\\leftskip=18pt\\relax\nFormat sample\n\\par}'), async () => {
      await expect(text(page, 'Format sample')).toHaveCSS('margin-left', '24px');
    });
  });
}

test('typing into a fresh document after each Home action keeps the ribbon visible', async ({ page }, testInfo) => {
  await source(page).fill(doc(''));
  await editor(page).click();
  await page.keyboard.type('Start ');
  for (const name of ['Bold', 'Italic', 'Underline']) {
    await button(page, name).click();
    await expectRibbon(page);
    await page.keyboard.type(`${name}word`);
    await button(page, name).click();
    await page.keyboard.type(' ');
  }
  await finish(page, testInfo, /Start \\textbf\{Boldword\} \\textit\{Italicword\} \\underline\{Underlineword\}/, async () => {
    expect(await markOf(page, 'Boldword', 'font-weight')).toBe('700');
    expect(await markOf(page, 'Italicword', 'font-style')).toBe('italic');
    expect(await markOf(page, 'Underlineword', 'text-decoration-line')).toBe('underline');
  }, { untouched: null });
});
