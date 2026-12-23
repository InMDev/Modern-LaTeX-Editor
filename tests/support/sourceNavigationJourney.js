import { expect } from '@playwright/test';
import { readFile } from 'node:fs/promises';
import fc from 'fast-check';
import { blockExternalRequests } from './documentJourney.js';

const sourceBox = page => page.getByRole('textbox', { name: 'LaTeX source' });
const panel = page => page.getByRole('complementary', { name: 'Find and outline' });
const trigger = page => page.getByRole('button', { name: 'Find and outline' });
const selected = input => input.evaluate(el => [el.selectionStart, el.selectionEnd]);
async function expectSelection(input, source, start, text) {
  const before = source.slice(0, start).replace(/\r\n?/g, '\n');
  await expect.poll(() => selected(input)).toEqual([before.length, before.length + text.replace(/\r\n?/g, '\n').length]);
  await expect(input).toBeFocused();
}

export function sourceNavigationJourneys(test, basePath = '/') {
  test.beforeEach(async ({ page, context, baseURL }) => {
    await blockExternalRequests(page, context, baseURL, basePath);
    await page.goto(new URL('?mode=document', baseURL).href);
    await expect(sourceBox(page)).toBeVisible();
  });

  test('find, highlight, navigate and replace source with native undo', async ({ page }, info) => {
    const input = sourceBox(page);
    const source = '\\section{Plan}\n🪴 a12 a12\n$e$ \\section{Plan}\nKeep.';
    await input.fill(source);
    await input.press('ControlOrMeta+f');
    const tools = panel(page);
    const query = tools.getByRole('textbox', { name: 'Find', exact: true });
    const status = tools.getByRole('status');
    const replacement = tools.getByRole('textbox', { name: 'Replace with' });
    await expect(query).toBeFocused();
    await query.fill('\\section{Plan}');
    await expect(status).toHaveText('2 matches');
    const marks = page.locator('.source-editor__highlight mark');
    expect((await marks.allTextContents()).join('')).toBe('\\section{Plan}'.repeat(2));
    await expect(page.locator('.source-editor__highlight')).toHaveAttribute('aria-hidden', 'true');
    await tools.getByRole('button', { name: 'Previous match' }).click();
    await expectSelection(input, source, source.lastIndexOf('\\section'), '\\section{Plan}');
    await tools.getByRole('button', { name: 'Next match' }).click();
    await expectSelection(input, source, 0, '\\section{Plan}');
    await query.fill('a(?<n>\\d+)');
    await tools.getByRole('checkbox', { name: 'Regular expression' }).check();
    await expect(status).toHaveText('2 matches');
    await tools.getByRole('button', { name: 'Previous match' }).click();
    await replacement.fill('b$<n>');
    await tools.getByRole('button', { name: 'Replace', exact: true }).click();
    const oneEdit = source.replace('a12 a12', 'a12 b12');
    await expect(input).toHaveValue(oneEdit);
    await expect(status).toHaveText('Match 1 of 1');
    await input.press('ControlOrMeta+z');
    await expect(input).toHaveValue(source);
    await expect(status).toContainText('of 2');
    await tools.getByRole('button', { name: 'Replace all' }).click();
    await expect(input).toHaveValue(source.replaceAll('a12', 'b12'));
    await expect(status).toHaveText('0 matches');
    await input.press('ControlOrMeta+z');
    await expect(input).toHaveValue(source);

    await query.fill('(?=a12)');
    await expect(status).toHaveText('2 matches');
    await expect(marks).toHaveCount(2);
    await replacement.fill('|');
    await tools.getByRole('button', { name: 'Replace all' }).click();
    await expect(input).toHaveValue(source.replaceAll('a12', '|a12'));
    await query.fill('[');
    await expect(status).toContainText(/regular expression/i);
    await expect(tools.getByRole('button', { name: 'Replace all' })).toBeDisabled();
    await query.fill('Plan');
    await expect(status).toHaveText('2 matches');
    await page.emulateMedia({ forcedColors: 'active' });
    await expect(marks.first()).toBeVisible();
    await expect(marks.first()).not.toHaveCSS('background-color', 'rgba(0, 0, 0, 0)');
    await page.screenshot({ path: info.outputPath('find-matches.png') });
    await query.press('Escape');
    await expect(trigger(page)).toBeFocused();
    await expect(marks).toHaveCount(0);
  });

  test('outline follows the caret and viewport and jumps between labels, references and bibliography entries', async ({ page }, info) => {
    const input = sourceBox(page);
    const source = ['\\chapter{Book}', '\\section{Introduction}', '\\label{sec:intro}', '\\subsection{Notes}',
      ...Array.from({ length: 80 }, (_, i) => 'Line ' + i), '\\section{Discussion}', '\\eqref{sec:intro}',
      '\\ref{sec:intro}', '\\cite{unknown, paper}', '\\bibitem{paper}'].join('\n');
    await input.fill(source);
    await page.getByRole('button', { name: 'Visual', exact: true }).click();
    await trigger(page).click();
    await expect(page.getByRole('button', { name: 'Source', exact: true })).toHaveAttribute('aria-pressed', 'true');
    const tools = panel(page);
    const intro = tools.getByRole('button', { name: 'Introduction', exact: true });
    const discussion = tools.getByRole('button', { name: 'Discussion', exact: true });
    await tools.getByRole('button', { name: 'Collapse Introduction' }).click();
    await expect(tools.getByRole('button', { name: 'Notes', exact: true })).toHaveCount(0);
    await tools.getByRole('button', { name: 'Expand Introduction' }).click();
    await intro.click();
    await expectSelection(input, source, source.indexOf('\\section{Introduction}'), '\\section{Introduction}');
    await expect(intro).toHaveAttribute('aria-current', 'location');
    await input.evaluate(el => { el.scrollTop = el.scrollHeight; });
    await expect(tools.getByRole('button', { name: 'Notes', exact: true })).toHaveAttribute('aria-current', 'location');
    await discussion.click();
    await expectSelection(input, source, source.indexOf('\\section{Discussion}'), '\\section{Discussion}');
    await expect(discussion).toHaveAttribute('aria-current', 'location');
    await expect.poll(() => input.evaluate(el => el.scrollTop)).toBeGreaterThan(0);

    const label = tools.getByRole('button', { name: '\\label{sec:intro}', exact: true });
    await label.click();
    await input.press('Shift+F10');
    const menu = page.getByRole('menu', { name: 'Jump to related source' });
    await expect(menu.getByRole('menuitem')).toHaveCount(2);
    await page.keyboard.press('End');
    await page.keyboard.press('Enter');
    await expectSelection(input, source, source.indexOf('\\ref{') + '\\ref{'.length, 'sec:intro');
    await page.screenshot({ path: info.outputPath('outline.png') });

    await tools.getByRole('button', { name: '\\cite{paper}', exact: true }).click();
    await input.press('Shift+F10');
    await menu.getByRole('menuitem', { name: /bibitem\{paper\}/ }).click();
    await expectSelection(input, source, source.lastIndexOf('paper'), 'paper');
    await trigger(page).click();
    // Use a genuine secondary-button click on the bibliography key in the painted source.
    const point = await input.evaluate(el => {
      const walker = document.createTreeWalker(el.previousElementSibling, NodeFilter.SHOW_TEXT);
      let offset = el.selectionStart + 2;
      for (let node; (node = walker.nextNode());) {
        if (offset < node.length) {
          const range = document.createRange();
          range.setStart(node, offset);
          range.setEnd(node, offset + 1);
          const r = range.getBoundingClientRect();
          return { x: r.left + r.width / 2, y: r.top + r.height / 2 };
        }
        offset -= node.length;
      }
    });
    await page.mouse.click(point.x, point.y, { button: 'right' });
    await menu.getByRole('menuitem', { name: /cite\{paper\}/ }).click();
    await expectSelection(input, source, source.indexOf('paper}'), 'paper');
    await expect(input).toHaveValue(source);
  });

  test('preserves generated mixed line endings during search, selection and replace all', async ({ page }) => {
    const input = sourceBox(page);
    await page.evaluate(() => { window.showOpenFilePicker = undefined; });
    await page.getByRole('button', { name: 'Source', exact: true }).click();
    const spec = fc.record({
      prefix: fc.array(fc.constantFrom('🪴', 'β', '\\textit{x}', ' ', '$x$', '任'), { minLength: 1, maxLength: 6 }),
      eol: fc.array(fc.constantFrom('\r\n', '\r', '\n'), { minLength: 2, maxLength: 5 }),
    });
    for (const { prefix, eol } of fc.sample(spec, { seed: 15122026, numRuns: 5 })) {
      const source = prefix.join('') + eol[0] + 'target' + eol.join('q') + 'target';
      await page.getByRole('button', { name: 'File menu' }).click();
      const chooser = page.waitForEvent('filechooser');
      await page.getByRole('menuitem', { name: /^Open/ }).click();
      await (await chooser).setFiles({ name: 'mixed.tex', mimeType: 'text/plain', buffer: Buffer.from(source) });
      await expect(input).toHaveValue(source.replace(/\r\n?/g, '\n'));
      await input.press('ControlOrMeta+f');
      const tools = panel(page);
      await tools.getByRole('textbox', { name: 'Find', exact: true }).fill('target');
      await expect(tools.getByRole('status')).toHaveText('2 matches');
      await tools.getByRole('button', { name: 'Previous match' }).click();
      await expectSelection(input, source, source.lastIndexOf('target'), 'target');
      await tools.getByRole('textbox', { name: 'Replace with' }).fill('$1');
      await tools.getByRole('button', { name: 'Replace all' }).click();
      const expected = source.replaceAll('target', () => '$1');
      await expect(input).toHaveValue(expected.replace(/\r\n?/g, '\n'));
      await page.getByRole('button', { name: 'File menu' }).click();
      const download = page.waitForEvent('download');
      await page.getByRole('menuitem', { name: /^Save\b/ }).click();
      expect(await readFile(await (await download).path(), 'utf8')).toBe(expected);
      await trigger(page).click();
    }
  });
}
