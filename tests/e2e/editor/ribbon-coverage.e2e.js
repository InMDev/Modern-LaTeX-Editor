import { test, expect } from '@playwright/test';
import { writeFile } from 'node:fs/promises';
import { blockExternalRequests } from '../../support/documentJourney.js';
import {
  ALLOWED_BLOCKED,
  doc,
  editor,
  literal,
  rebuildVisual,
  selectText,
  source,
} from '../../support/wysiwygInsert.js';

const button = (page, name) => page.getByRole('button', { name, exact: true });
const ribbonTab = (page, name) => page.getByRole('tab', { name, exact: true });
const homePanel = (page) => page.getByRole('tabpanel', { name: 'Home' });
// Visual serialization pads the document body with blank lines; those are not content.
const normalizeBoundary = (latex) => latex
  .replace(/\\begin\{document\}\s*/, '\\begin{document}\n')
  .replace(/\s*\\end\{document\}/, '\n\\end{document}');
const expectSource = (page, expected) => expect
  .poll(async () => normalizeBoundary(await source(page).inputValue()))
  .toBe(normalizeBoundary(expected));

async function seed(page, body, marker) {
  await source(page).fill(doc(body));
  await expect(editor(page)).toContainText(marker);
  return source(page).inputValue();
}

const blockedByPage = new WeakMap();
test.use({ viewport: { width: 1920, height: 900 } });
test.beforeEach(async ({ page, context, baseURL }, testInfo) => {
  blockedByPage.set(page, await blockExternalRequests(page, context, baseURL));
  await page.goto(new URL('?mode=document', baseURL).href);
  await expect(page).toHaveTitle('Modern LaTex');
  await expect(button(page, 'File menu')).toBeVisible();
  await expect(button(page, 'Split')).toBeVisible();
  await expect(source(page)).toHaveValue(/Rich Text and Math Demo/);
  await expect(editor(page)).toBeVisible();
  await page.screenshot({ path: testInfo.outputPath('before.png'), fullPage: true });
});
test.afterEach(async ({ page }, testInfo) => {
  const blocked = blockedByPage.get(page) || [];
  const body = JSON.stringify(blocked, null, 2);
  await testInfo.attach('blocked-requests', { body, contentType: 'application/json' });
  await writeFile(testInfo.outputPath('blocked-requests.json'), body);
  await page.screenshot({ path: testInfo.outputPath('result.png'), fullPage: true });
  expect(blocked.filter((url) => !ALLOWED_BLOCKED.has(url))).toEqual([]);
});

test('Home Inline Code toggles off source-loaded code and restores the original LaTeX', async ({ page }) => {
  const original = await seed(page, 'Coverage code sample\n\nLeave this alone.', 'Coverage code sample');
  const inlineCode = homePanel(page).getByRole('button', { name: 'Inline Code', exact: true });

  await selectText(page, 'code sample');
  await inlineCode.click();
  const code = editor(page).locator('code.texure-inline-code');
  await expect(code).toHaveText('code sample');
  await expect(source(page)).toHaveValue(literal(String.raw`Coverage \texttt{code sample}`));

  await rebuildVisual(page);
  await expect(code).toHaveText('code sample');
  await selectText(page, 'code sample');
  await inlineCode.click();
  await expect(code).toHaveCount(0);
  await expect(editor(page).getByText('Coverage code sample', { exact: true })).toBeVisible();
  await expect(source(page)).not.toHaveValue(/\\texttt/);
  await expectSource(page, original);

  await rebuildVisual(page);
  await expect(editor(page).locator('code')).toHaveCount(0);
  await expectSource(page, original);
});

test('Home Inline Code toggles off a partial selection inside code without losing text', async ({ page }) => {
  await seed(page, String.raw`Coverage \texttt{alpha beta} tail.`, 'Coverage');
  await selectText(page, 'beta');
  await homePanel(page).getByRole('button', { name: 'Inline Code', exact: true }).click();
  await expect(editor(page).locator('code.texure-inline-code')).toHaveText(/^alpha\s?$/);
  await expect(source(page)).toHaveValue(/Coverage \\texttt\{alpha ?\} ?beta ?tail\./);
  await expect(editor(page)).toContainText(/Coverage alpha\s?beta tail\./);
  await rebuildVisual(page);
  await expect(editor(page).locator('code.texure-inline-code')).toHaveText(/^alpha\s?$/);
  await expect(editor(page)).toContainText(/Coverage alpha\s?beta tail\./);
});

test('contextual Equation tab appears while editing math and disappears after leaving it', async ({ page }) => {
  const original = await seed(page, 'Equation coverage $a^2$ here.\n\nPlain paragraph.', 'Equation coverage');
  const equationTab = ribbonTab(page, 'Equation');
  await expect(equationTab).toHaveCount(0);
  await expect(ribbonTab(page, 'Home')).toHaveAttribute('aria-selected', 'true');

  await editor(page).locator('.math-inline').click();
  await expect(equationTab).toBeVisible();
  await expect(equationTab).toHaveAttribute('aria-selected', 'true');
  await expect(page.getByRole('tabpanel', { name: 'Equation' })).toBeVisible();
  await expect(editor(page).locator('.math-inline input')).toHaveValue('a^2');

  await editor(page).getByText('Plain paragraph.', { exact: true }).click();
  await expect(equationTab).toHaveCount(0);
  await expect(page.getByRole('tabpanel', { name: 'Equation' })).toHaveCount(0);
  await expect(page.getByRole('tabpanel')).toHaveCount(1);
  await expect(editor(page).locator('.math-inline input')).toHaveCount(0);
  await expect(editor(page).locator('.math-inline .katex')).toBeVisible();
  await expectSource(page, original);

  await rebuildVisual(page);
  await expect(equationTab).toHaveCount(0);
  await editor(page).locator('.math-inline').click();
  await expect(equationTab).toHaveAttribute('aria-selected', 'true');
  await editor(page).getByText('Plain paragraph.', { exact: true }).click();
  await expect(equationTab).toHaveCount(0);
  await expectSource(page, original);
});

const marginOf = (locator) => locator.evaluate((el) => getComputedStyle(el).marginLeft);

test('Increase and Decrease Indent on a quote survive a rebuild and restore the original source', async ({ page }) => {
  // Seeded in the serializer's canonical quote layout so exact equality proves preservation.
  const original = await seed(page, String.raw`\begin{quote}
Quote coverage sample
\end{quote}

Leave this alone.`, 'Quote coverage sample');
  const quote = () => editor(page).locator('blockquote').filter({ hasText: 'Quote coverage sample' });
  await expect(quote()).toHaveCount(1);
  // The indent can be on the quote or on the paragraph inside it, so measure where the text starts.
  const textLeft = () => quote().evaluate((el) => {
    const range = document.createRange();
    range.selectNodeContents(el);
    return Math.round(range.getClientRects()[0].left - el.parentElement.getBoundingClientRect().left);
  });
  const start = await textLeft();

  await selectText(page, 'Quote coverage sample');
  await button(page, 'Increase Indent').click();
  await expect.poll(textLeft).toBe(start + 24);
  await expect(source(page)).toHaveValue(literal(String.raw`\leftskip=18pt`));
  await expect(source(page)).toHaveValue(literal(String.raw`\begin{quote}`));

  await rebuildVisual(page);
  await expect(quote()).toHaveCount(1);
  await expect.poll(textLeft).toBe(start + 24);
  await expect(editor(page).getByText('Leave this alone.', { exact: true })).toHaveCSS('margin-left', '0px');

  await selectText(page, 'Quote coverage sample');
  await button(page, 'Decrease Indent').click();
  await expect.poll(textLeft).toBe(start);
  await expect(source(page)).not.toHaveValue(/\\leftskip/);
  await expectSource(page, original);

  await rebuildVisual(page);
  await expect(quote()).toHaveCount(1);
  await expectSource(page, original);
});

test('Increase and Decrease Indent on a list item survive a rebuild and restore the original source', async ({ page }) => {
  // Seeded in the serializer's canonical item indentation so exact equality proves preservation.
  const original = await seed(page, String.raw`\begin{itemize}
  \item List coverage sample
  \item Leave this alone.
\end{itemize}`, 'List coverage sample');
  const item = () => editor(page).locator('li').filter({ hasText: 'List coverage sample' });
  const other = () => editor(page).locator('li').filter({ hasText: 'Leave this alone.' });

  await selectText(page, 'List coverage sample');
  await button(page, 'Increase Indent').click();
  await expect.poll(() => marginOf(item())).toBe('24px');
  await expect(source(page)).toHaveValue(literal(String.raw`\leftskip=18pt`));
  await expect(source(page)).toHaveValue(literal('List coverage sample'));
  await expect(source(page)).toHaveValue(literal('Leave this alone.'));

  await rebuildVisual(page);
  await expect(editor(page).locator('li')).toHaveCount(2);
  await expect(item()).toHaveCount(1);
  await expect.poll(() => marginOf(item())).toBe('24px');
  await expect.poll(() => marginOf(other())).toBe('0px');

  await selectText(page, 'List coverage sample');
  await button(page, 'Decrease Indent').click();
  await expect.poll(() => marginOf(item())).toBe('0px');
  await expect(source(page)).not.toHaveValue(/\\leftskip/);
  await expect(editor(page).locator('li')).toHaveCount(2);
  await expectSource(page, original);

  await rebuildVisual(page);
  await expect(editor(page).locator('ul > li')).toHaveCount(2);
  await expectSource(page, original);
});
