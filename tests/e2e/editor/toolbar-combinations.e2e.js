import { test, expect } from '@playwright/test';
import { blockExternalRequests } from '../../support/documentJourney.js';
import { doc, editor, rebuildVisual, selectText, source } from '../../support/wysiwygInsert.js';

const headings = ['Normal', 'Title', 'Heading 1', 'Heading 2', 'Heading 3', 'Heading 4'];
const families = ['Serif', 'Sans', 'Monospace'];
const alignments = { 'Align Left': 'flushleft', 'Align Center': 'center', 'Align Right': 'flushright', Justify: 'justify' };
const lists = { 'Bullet List': 'itemize', 'Numbered List': 'enumerate' };
const marks = { Bold: 'textbf', Italic: 'textit', Underline: 'underline', 'Inline Code': 'texttt' };
const controls = [
  ...Object.keys(marks), ...Object.keys(alignments), ...Object.keys(lists),
  'Increase Indent', 'Decrease Indent', ...headings, ...families,
  'Increase font size (1px)', 'Decrease font size (1px)', 'Font size in pixels',
];
const button = (page, name) => page.getByRole('button', { name, exact: true });
const sentinel = '\\section{Untouched}';
test.describe.configure({ mode: 'parallel' });

function applyExpected(state, name, sizeInBox) {
  if (name === 'Inline Code') state.family = state.family === 'mono' ? '' : 'mono';
  else if (name in marks) state[name.toLowerCase()] = !state[name.toLowerCase()];
  else if (name in alignments) state.align = { flushleft: 'left', center: 'center', flushright: 'right', justify: 'justify' }[alignments[name]];
  else if (name in lists) {
    const tag = name === 'Bullet List' ? 'ul' : 'ol';
    state.list = state.list === tag ? '' : tag;
  } else if (name === 'Increase Indent') state.indent += 24;
  else if (name === 'Decrease Indent') state.indent = Math.max(0, state.indent - 24);
  else if (headings.includes(name)) {
    if (name === 'Normal' && state.heading) state.bold = false;
    state.heading = name === 'Normal' ? '' : name === 'Title' ? 'h1' : 'h' + name.at(-1);
    if (state.heading) state.bold = true;
  } else if (families.includes(name)) state.family = { Serif: 'serif', Sans: 'sans', Monospace: 'mono' }[name];
  else {
    const px = name === 'Font size in pixels' ? 24 : sizeInBox + (name.startsWith('Increase') ? 1 : -1);
    state.sizePt = Math.min(96, Math.max(6, px)) * 0.75;
  }
}

async function apply(page, name) {
  if (headings.includes(name)) {
    await button(page, 'Heading Styles').click();
    await page.getByRole('menuitem', { name: new RegExp(`^${name} `) }).click();
  } else if (families.includes(name)) {
    await page.getByRole('combobox', { name: 'Family' }).selectOption({ label: name });
  } else if (name === 'Font size in pixels') {
    const size = page.getByRole('spinbutton', { name });
    await size.fill('24');
    await size.press('Enter');
  } else {
    await button(page, name).click();
  }
}

async function selectWord(page, word) {
  await selectText(page, word);
  await editor(page).dispatchEvent('mouseup');
}

async function loadWord(page, word) {
  await source(page).fill(doc(`${word}\n\n${sentinel}`));
  // A real click waits for the rendered document before installing the selection.
  await editor(page).getByText(word, { exact: true }).click();
  await selectWord(page, word);
}

const plain = () => ({ bold: false, italic: false, underline: false, family: '', sizePt: 0, align: '', indent: 0, heading: '', list: '' });

// Inspect what the user formatted. Ignore decorative stylesheet defaults and record the
// formatting the source must carry across a real unmount/remount of the visual surface.
function formattingAt(root, word) {
  const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
  while (walker.nextNode() && !walker.currentNode.data.includes(word)) { /* find the selected word */ }
  if (walker.currentNode === root || !walker.currentNode.textContent.includes(word)) throw Error('Lost ' + word);
  const path = [];
  for (let el = walker.currentNode.parentElement; el && el !== root; el = el.parentElement) path.unshift(el);
  const state = { bold: false, italic: false, underline: false, family: '', sizePt: 0, align: '', indent: 0, heading: '', list: '' };
  for (const el of path) {
    const tag = el.localName;
    const s = el.style;
    if (/^h[1-4]$/.test(tag)) { state.heading = tag; state.bold = true; }
    if (['b', 'strong'].includes(tag)) state.bold = true;
    if (s.fontWeight) state.bold = s.fontWeight === 'bold' || Number(s.fontWeight) >= 600;
    if (['i', 'em'].includes(tag)) state.italic = true;
    if (s.fontStyle) state.italic = s.fontStyle !== 'normal';
    if (tag === 'u' || s.textDecorationLine.includes('underline')) state.underline = true;
    if (tag === 'code') state.family = 'mono';
    if (s.fontFamily) state.family = s.fontFamily.includes('mono') ? 'mono' : s.fontFamily.includes('sans') ? 'sans' : 'serif';
    if (s.fontSize) state.sizePt = Math.round(parseFloat(s.fontSize) * (s.fontSize.endsWith('pt') ? 1 : 0.75) * 1000) / 1000;
    if (s.textAlign) state.align = s.textAlign;
    if (s.marginLeft) state.indent += parseFloat(s.marginLeft);
    if (tag === 'ul' || tag === 'ol') state.list = tag;
  }
  return state;
}

function checkSource(latex, word, style) {
  expect(latex.split(sentinel)).toHaveLength(2);
  const [body, tail] = latex.split('\\begin{document}')[1].split(sentinel);
  expect(tail.trim()).toBe('\\end{document}');
  expect(body.split(word)).toHaveLength(2);
  const [before, after] = body.split(word);
  const commands = [];
  if (style.heading) commands.push({ h1: 'section', h2: 'subsection', h3: 'subsubsection', h4: 'paragraph' }[style.heading]);
  if (style.bold && !style.heading) commands.push('textbf');
  if (!style.bold && style.heading) commands.push('textmd');
  if (style.italic) commands.push('textit');
  if (style.underline) commands.push('underline');
  if (style.family) commands.push({ mono: 'texttt', serif: 'textrm', sans: 'textsf' }[style.family]);
  for (const command of commands) expect(before).toContain('\\' + command + '{');
  for (const env of [
    { ul: 'itemize', ol: 'enumerate' }[style.list],
    { center: 'center', justify: 'justify', left: 'flushleft', right: 'flushright' }[style.align],
  ].filter(Boolean)) {
    expect(before.lastIndexOf('\\begin{' + env + '}')).toBeGreaterThan(before.lastIndexOf('\\end{' + env + '}'));
    expect(after).toContain('\\end{' + env + '}');
  }
  if (style.list) expect(before).toContain('\\item');
  if (style.list && style.heading) expect(before.indexOf('\\item')).toBeLessThan(before.indexOf('\\' + commands[0] + '{'));
  if (style.sizePt) expect(before).toContain('\\fontsize{' + style.sizePt + 'pt}');
  expect(body.match(/\\fontsize\{/g) || []).toHaveLength(style.sizePt ? 1 : 0);
  expect(body.match(/\\(?:textrm|textsf|texttt)\{/g) || []).toHaveLength(style.family ? 1 : 0);
  expect(body.match(/\\leftskip\b/g) || []).toHaveLength(style.indent ? 1 : 0);
  if (style.indent) {
    const distance = style.indent * 0.75 + 'pt';
    expect(before).toContain(style.align ? '\\advance\\leftskip by ' + distance : '\\leftskip=' + distance);
  }
}

test.beforeEach(async ({ page, context, baseURL }) => {
  await blockExternalRequests(page, context, baseURL);
  await page.goto(new URL('?mode=document', baseURL).href);
  await expect(editor(page)).toBeVisible();
});

// Group by first action so all ordered pairs run without 576 browser startups.
for (const [i, first] of controls.entries()) {
  test(`Home pairs starting with ${first} preserve the selected word's LaTeX`, async ({ page }) => {
    test.setTimeout(120_000);
    for (const [j, second] of controls.entries()) {
      await test.step(`${first} then ${second}`, async () => {
        const word = `Target${i}x${j}`;
        await loadWord(page, word);
        const expected = plain();
        for (const action of [first, second]) {
          await selectWord(page, word);
          const size = Number(await page.getByRole('spinbutton', { name: 'Font size in pixels' }).inputValue());
          applyExpected(expected, action, size);
          await apply(page, action);
          expect(await editor(page).evaluate(formattingAt, word)).toEqual(expected);
          checkSource(await source(page).inputValue(), word, expected);
        }
        const latex = await source(page).inputValue();
        await rebuildVisual(page);
        expect(await editor(page).evaluate(formattingAt, word)).toEqual(expected);
        expect(await source(page).inputValue()).toBe(latex);
      });
    }
  });
}

// Independent output examples also catch a toolbar action that silently changes nothing.
for (const [list, listEnv] of Object.entries(lists)) {
  for (const [align, alignEnv] of Object.entries(alignments)) {
    test(`${align} applies to only the selected ${list} item`, async ({ page }) => {
      const listDoc = `\\begin{${listEnv}}\n  \\item First\n  \\item Second\n\\end{${listEnv}}`;
      await source(page).fill(doc(listDoc));
      await editor(page).getByText('First', { exact: true }).click();
      await selectWord(page, 'First');
      await apply(page, align);
      const expected = listDoc.replace('First', `\\begin{${alignEnv}}\nFirst\n\\end{${alignEnv}}`);
      const latex = await source(page).inputValue();
      expect(latex.split('\\begin{document}')[1].split('\\end{document}')[0].trim()).toBe(expected);
      await rebuildVisual(page);
      expect((await editor(page).evaluate(formattingAt, 'First')).align).toBe({ flushleft: 'left', flushright: 'right', center: 'center', justify: 'justify' }[alignEnv]);
      expect((await editor(page).evaluate(formattingAt, 'Second')).align).toBe('');
    });
  }
}

for (const [mark, command] of Object.entries(marks).filter(([name]) => name !== 'Inline Code')) {
  for (const first of [mark, 'Inline Code']) {
    const second = first === mark ? 'Inline Code' : mark;
    test(`${first} then ${second} keeps both commands on the selected text`, async ({ page }) => {
      await loadWord(page, 'Target');
      await apply(page, first);
      await selectWord(page, 'Target');
      await apply(page, second);
      const body = (await source(page).inputValue()).split('\\begin{document}')[1].split(sentinel)[0].trim();
      expect([`\\texttt{\\${command}{Target}}`, `\\${command}{\\texttt{Target}}`]).toContain(body);
      await rebuildVisual(page);
      const styles = await editor(page).evaluate(formattingAt, 'Target');
      expect(styles.family).toBe('mono');
      expect(styles[mark.toLowerCase()]).toBe(true);
    });
  }
}

async function selectParagraph(page) {
  const paragraph = editor(page).locator('p').first();
  await paragraph.evaluate(p => {
    p.closest('[contenteditable="true"]').focus();
    const range = document.createRange();
    range.selectNodeContents(p);
    window.getSelection().removeAllRanges();
    window.getSelection().addRange(range);
  });
  await editor(page).dispatchEvent('mouseup');
}

const bodyOf = async page => (await source(page).inputValue()).split('\\begin{document}')[1].split('\\end{document}')[0].trim();

test('font size replaces earlier sizes across styled words and Inline Code can be toggled twice without reselecting', async ({ page }) => {
  await source(page).fill(doc('\\textbf{Alpha} beta'));
  await editor(page).getByText('Alpha', { exact: true }).click();
  await selectParagraph(page);
  const size = page.getByRole('spinbutton', { name: 'Font size in pixels' });
  for (const [pixels, pt, baseline] of [[20, 15, 18], [25, 18.75, 22.5], [24, 18, 21.6]]) {
    await size.fill(String(pixels));
    await size.press('Enter');
    expect(await bodyOf(page)).toBe(`{\\fontsize{${pt}pt}{${baseline}pt}\\selectfont \\textbf{Alpha} beta}`);
  }
  const before = await bodyOf(page);
  await button(page, 'Inline Code').click();
  expect(await bodyOf(page)).toContain('\\texttt{\\textbf{Alpha} beta}');
  await button(page, 'Inline Code').click();
  expect(await bodyOf(page)).toBe(before);
  await rebuildVisual(page);
  await expect(editor(page).getByText('Alpha', { exact: true })).toHaveCSS('font-weight', /^(bold|700)$/);
});

test('the font family dropdown reflects the new selection and applies the same choice to a second word', async ({ page }) => {
  await source(page).fill(doc('First second'));
  await editor(page).getByText('First second').click();
  const family = page.getByRole('combobox', { name: 'Family' });
  for (const word of ['First', 'second']) {
    await selectWord(page, word);
    await expect(family).toHaveValue('serif');
    await family.focus();
    await family.press('m');
    await expect(family).toHaveValue('mono');
    expect(await bodyOf(page)).toContain('\\texttt{' + word + '}');
  }
  expect(await bodyOf(page)).toBe('\\texttt{First} \\texttt{second}');
});

test('turning off Inline Code for a styled selection after reload keeps surrounding code and bold text', async ({ page }) => {
  await source(page).fill(doc('Before \\texttt{one \\textbf{two} three} after.'));
  await editor(page).getByText('two', { exact: true }).click();
  await selectWord(page, 'two');
  await button(page, 'Inline Code').click();
  expect(await bodyOf(page)).toBe('Before \\texttt{one }\\textbf{two}\\texttt{ three} after.');
  await rebuildVisual(page);
  await expect(editor(page).getByText('two', { exact: true })).toHaveCSS('font-weight', /^(bold|700)$/);
  expect((await editor(page).evaluate(formattingAt, 'two')).family).toBe('');
});

test('indent buttons set the first paragraph of a fresh document and serialize each change exactly once', async ({ page }) => {
  await source(page).fill(doc(''));
  await expect(editor(page)).toHaveText('');
  await editor(page).click();
  await button(page, 'Increase Indent').click();
  await page.keyboard.type('First paragraph');
  for (const [action, distance] of [[null, 18], ['Increase Indent', 36], ['Decrease Indent', 18], ['Decrease Indent', 0]]) {
    if (action) await button(page, action).click();
    expect(await bodyOf(page)).toBe(distance ? `{\\leftskip=${distance}pt\\relax\nFirst paragraph\n\\par}` : 'First paragraph');
  }
  await rebuildVisual(page);
  expect((await editor(page).evaluate(formattingAt, 'First paragraph')).indent).toBe(0);
});

function* markOrders(order) {
  yield order;
  for (const mark of Object.keys(marks)) {
    if (!order.includes(mark)) yield* markOrders([...order, mark]);
  }
}

for (const first of Object.keys(marks)) {
  test(`all text mark combinations starting with ${first} can be applied and toggled off`, async ({ page }) => {
    test.setTimeout(120_000);
    let i = 0;
    for (const order of markOrders([first])) {
      await test.step(order.join(' → '), async () => {
        const word = 'MarkTarget' + i++;
        await loadWord(page, word);
        const expected = plain();
        for (const action of order) {
          await apply(page, action);
          applyExpected(expected, action);
          checkSource(await source(page).inputValue(), word, expected);
        }
        await rebuildVisual(page);
        expect(await editor(page).evaluate(formattingAt, word)).toEqual(expected);
        await selectWord(page, word);
        for (const action of [...order].reverse()) {
          await apply(page, action);
          applyExpected(expected, action);
          checkSource(await source(page).inputValue(), word, expected);
        }
        expect(await bodyOf(page)).toBe(word + '\n\n' + sentinel);
      });
    }
  });
}

test('every Home formatting control has a LaTeX expectation in the combination tests', async ({ page }) => {
  const home = page.getByRole('tabpanel', { name: 'Home' });
  const direct = controls.filter(name => !headings.includes(name) && !families.includes(name) && name !== 'Font size in pixels');
  await expect(home.getByRole('button')).toHaveCount(direct.length + 1);
  for (const name of [...direct, 'Heading Styles']) {
    await expect(home.getByRole('button', { name, exact: true })).toHaveCount(1);
  }
  await expect(home.getByRole('spinbutton')).toHaveCount(1);
  await expect(home.getByRole('combobox')).toHaveCount(1);
  await expect(home.getByRole('option')).toHaveText(families);
  await button(page, 'Heading Styles').click();
  await expect(page.getByRole('menuitem')).toHaveCount(headings.length);
  for (const name of headings) await expect(page.getByRole('menuitem', { name: new RegExp('^' + name + ' ') })).toHaveCount(1);
});
