import { test, expect } from '@playwright/test';
import { writeFile } from 'node:fs/promises';
import { blockExternalRequests } from '../../support/documentJourney.js';

const doc = (body) => `\\documentclass{article}\n\\begin{document}\n${body}\n\\end{document}`;
const SEED = doc('Ribbon flow paragraph one.\n\nInline $a^2$ math.\n\n\\[ x+y \\]\n\nRibbon flow last paragraph.');
const source = (page) => page.getByRole('textbox', { name: 'LaTeX source' });
const editor = (page) => page.locator('.latex-render-visual-editor[contenteditable="true"]');
const button = (page, name) => page.getByRole('button', { name, exact: true });
const ribbonTab = (page, name) => page.getByRole('tab', { name, exact: true });
const equationPanel = (page) => page.getByRole('tabpanel', { name: 'Equation' });
const mathField = (page) => editor(page).locator('.math-inline input, .math-inline textarea, .math-block input, .math-block textarea');

async function dragSplitTo(page, fraction) {
  const sep = page.getByRole('separator', { name: 'Resize split panes' });
  const b = await sep.boundingBox();
  const y = b.y + b.height / 2;
  await page.mouse.move(b.x + b.width / 2, y);
  await page.mouse.down();
  await page.mouse.move(page.viewportSize().width * fraction, y, { steps: 8 });
  await page.mouse.up();
}

// Records the ribbon on every animation frame so a one-frame blank panel cannot slip between assertions.
async function startFrameRecorder(page) {
  await page.evaluate(() => {
    const frames = [];
    window.__ribbonFrames = frames;
    const tick = () => {
      const list = document.querySelector('[role="tablist"][aria-label="Ribbon Tabs"]');
      if (list) {
        const root = list.closest('.w-full.border-b');
        const collapsed = !!root.querySelector('button[aria-label="Expand Ribbon"]');
        frames.push({
          phase: window.__ribbonPhase,
          tabs: [...list.querySelectorAll('[role="tab"]')].map((t) => t.textContent.trim()),
          selected: [...list.querySelectorAll('[role="tab"]')].filter((t) => t.getAttribute('aria-selected') === 'true').map((t) => t.textContent.trim()),
          panels: [...root.querySelectorAll('[role="tabpanel"]')].map((p) => document.getElementById(p.getAttribute('aria-labelledby'))?.textContent.trim() ?? '?'),
          collapsed,
        });
      }
      if (window.__ribbonFrames === frames) requestAnimationFrame(tick);
    };
    requestAnimationFrame(tick);
  });
}
const setPhase = (page, phase) => page.evaluate((p) => { window.__ribbonPhase = p; }, phase);
const stopFrameRecorder = (page) => page.evaluate(() => {
  const frames = window.__ribbonFrames || [];
  window.__ribbonFrames = null;
  return frames;
});

// Geometry of every ribbon header control relative to the visible part of its pane.
const headerGeometry = (page) => page.evaluate(() => {
  const list = document.querySelector('[role="tablist"][aria-label="Ribbon Tabs"]');
  const root = list.closest('.w-full.border-b');
  const pane = root.parentElement.getBoundingClientRect();
  const right = Math.min(pane.right, window.innerWidth);
  const controls = [...list.querySelectorAll('[role="tab"]'), ...root.querySelectorAll('button[aria-label="Collapse Ribbon"], button[aria-label="Expand Ribbon"]')];
  return controls.map((el) => {
    const r = el.getBoundingClientRect();
    const top = document.elementFromPoint(Math.min(r.left + r.width / 2, window.innerWidth - 1), r.top + r.height / 2);
    return {
      name: el.getAttribute('aria-label') || el.textContent.trim(),
      left: Math.round(r.left),
      right: Math.round(r.right),
      paneLeft: Math.round(pane.left),
      paneRight: Math.round(right),
      inside: r.left >= pane.left - 0.5 && r.right <= right + 0.5,
      hittable: !!top && (top === el || el.contains(top)),
    };
  });
});

const splitScroll = (page) => page.getByRole('separator', { name: 'Resize split panes' }).evaluate((sep) => ({
  scrollLeft: sep.parentElement.scrollLeft,
  sourceLeft: Math.round(sep.previousElementSibling.getBoundingClientRect().left),
}));

const blockedByPage = new WeakMap();
test.use({ viewport: { width: 1600, height: 900 } });
test.beforeEach(async ({ page, context, baseURL }, testInfo) => {
  blockedByPage.set(page, await blockExternalRequests(page, context, baseURL));
  await page.goto(new URL('?mode=document', baseURL).href);
  await expect(page).toHaveTitle('Modern LaTex');
  await expect(button(page, 'File menu')).toBeVisible();
  await expect(button(page, 'Split')).toHaveAttribute('aria-pressed', 'true');
  await expect(source(page)).toHaveValue(/Rich Text and Math Demo/);
  await expect(editor(page)).toBeVisible();
  await source(page).fill(SEED);
  await expect(editor(page)).toContainText('Ribbon flow last paragraph.');
  await expect(ribbonTab(page, 'Home')).toHaveAttribute('aria-selected', 'true');
  await page.screenshot({ path: testInfo.outputPath('before.png') });
});
test.afterEach(async ({ page }, testInfo) => {
  await page.screenshot({ path: testInfo.outputPath('after.png') });
  await writeFile(testInfo.outputPath('source.tex'), await source(page).inputValue().catch(() => ''));
  const body = Buffer.from(JSON.stringify(blockedByPage.get(page) || [], null, 2));
  await testInfo.attach('blocked-requests', { body, contentType: 'application/json' });
  await writeFile(testInfo.outputPath('blocked-requests.json'), body);
});

const commitPaths = [
  { name: 'inline Enter', start: 'Home', target: '.math-inline', commit: (page) => page.keyboard.press('Enter') },
  { name: 'block Enter', start: 'Home', target: '.math-block', commit: (page) => page.keyboard.press('Enter') },
  { name: 'inline confirm button', start: 'Home', target: '.math-inline', commit: (page) => editor(page).locator('button[title="Confirm equation"]').click() },
  { name: 'inline click paragraph', start: 'Home', target: '.math-inline', commit: (page) => editor(page).getByText('Ribbon flow paragraph one.').click() },
  { name: 'inline Enter from Insert', start: 'Insert', target: '.math-inline', commit: (page) => page.keyboard.press('Enter') },
];

for (const path of commitPaths) {
  test(`flow 1: opening and committing an equation (${path.name}) never shows a blank ribbon panel`, async ({ page }, testInfo) => {
    if (path.start !== 'Home') await ribbonTab(page, path.start).click();
    await expect(ribbonTab(page, path.start)).toHaveAttribute('aria-selected', 'true');
    await startFrameRecorder(page);

    await setPhase(page, 'opening');
    await editor(page).locator(path.target).click();
    await expect(mathField(page)).toBeFocused();
    await expect(equationPanel(page)).toBeVisible();
    await setPhase(page, 'closing');
    await path.commit(page);
    await expect(mathField(page)).toHaveCount(0);
    await expect(ribbonTab(page, 'Equation')).toHaveCount(0);
    await expect(ribbonTab(page, path.start)).toHaveAttribute('aria-selected', 'true');
    await expect(page.getByRole('tabpanel')).toHaveCount(1);
    const mark = await page.evaluate(() => window.__ribbonFrames.length);
    await expect.poll(() => page.evaluate(() => window.__ribbonFrames.length)).toBeGreaterThanOrEqual(mark + 5);
    const frames = await stopFrameRecorder(page);
    await writeFile(testInfo.outputPath('frames.json'), JSON.stringify(frames, null, 2));

    // Each frame must select exactly one tab and show only its panel: Equation while the Equation tab exists, the start tab otherwise.
    const expected = (f) => (f.tabs.includes('Equation') ? 'Equation' : path.start);
    const mismatched = (f) => !f.collapsed && (f.selected.join() !== expected(f) || f.panels.join() !== expected(f));
    for (const [phase, settled] of [['opening', 'Equation'], ['closing', path.start]]) {
      const seen = frames.filter((f) => f.phase === phase);
      expect(seen.length, `${phase} frames recorded`).toBeGreaterThan(0);
      expect(seen.filter(mismatched), `${phase} frames whose selected tab or panel disagrees with the Equation tab`).toEqual([]);
      expect(seen.at(-1).selected, `${phase} settles on ${settled}`).toEqual([settled]);
    }
    const after = await source(page).inputValue();
    for (const fragment of ['Ribbon flow paragraph one.', 'Inline $a^2$ math.', 'Ribbon flow last paragraph.', '\\begin{document}', '\\end{document}']) {
      expect(after.split(fragment).length - 1, fragment).toBe(1);
    }
    expect(after).toMatch(/\\\[\s*x\+y\s*\\\]/);
  });
}

test('flow 1: reloading while an equation is open from Insert restores Insert, not the transient Equation tab', async ({ page }) => {
  await ribbonTab(page, 'Insert').click();
  await expect(ribbonTab(page, 'Insert')).toHaveAttribute('aria-selected', 'true');
  await editor(page).locator('.math-inline').click();
  await expect(equationPanel(page)).toBeVisible();
  expect(await page.evaluate(() => localStorage.getItem('texure.ribbon.activeTab'))).toBe('insert');

  await page.reload();
  await expect(editor(page)).toBeVisible();
  await expect(ribbonTab(page, 'Equation')).toHaveCount(0);
  await expect(ribbonTab(page, 'Insert')).toHaveAttribute('aria-selected', 'true');
  await expect(page.getByRole('tabpanel')).toHaveCount(1);
  await expect(page.getByRole('tabpanel', { name: 'Insert' })).toBeVisible();
});

test('flow 2: leaving the palette Group select for the source commits the equation and closes the Equation tab', async ({ page }, testInfo) => {
  await editor(page).locator('.math-inline').click();
  await expect(mathField(page)).toBeFocused();
  await page.keyboard.press('End');
  await page.keyboard.type('+b');
  await equationPanel(page).getByLabel('Group').click();
  await page.keyboard.press('Escape');
  await expect(equationPanel(page)).toBeVisible();

  await source(page).click();
  await expect(ribbonTab(page, 'Equation')).toHaveCount(0);
  await expect(equationPanel(page)).toHaveCount(0);
  await expect(mathField(page)).toHaveCount(0);
  await expect(editor(page).locator('.math-inline .katex')).toBeVisible();
  await expect(ribbonTab(page, 'Home')).toHaveAttribute('aria-selected', 'true');
  await expect(source(page)).toHaveValue(/Inline \$a\^2\+b\$ math\./);
  await page.screenshot({ path: testInfo.outputPath('left-for-source.png') });
});

test('flow 2: leaving the palette Group select for a paragraph leaves no orphaned equation field or preview', async ({ page }, testInfo) => {
  await editor(page).locator('.math-inline').click();
  await page.keyboard.press('End');
  await page.keyboard.type('+b');
  await equationPanel(page).getByLabel('Group').click();
  await page.keyboard.press('Escape');

  await editor(page).getByText('Ribbon flow paragraph one.').click();
  await expect(ribbonTab(page, 'Equation')).toHaveCount(0);
  await expect(mathField(page)).toHaveCount(0);
  await expect(editor(page).locator('button[title="Confirm equation"]')).toHaveCount(0);
  await expect(page.locator('body > div[style*="position: fixed"] .katex')).toHaveCount(0);
  await expect(editor(page).locator('.math-inline .katex')).toBeVisible();
  await expect(source(page)).toHaveValue(/Inline \$a\^2\+b\$ math\./);
  await page.screenshot({ path: testInfo.outputPath('left-for-paragraph.png') });
});

async function openWithPendingEdit(page) {
  await editor(page).locator('.math-inline').click();
  await expect(mathField(page)).toBeFocused();
  await page.keyboard.press('End');
  await page.keyboard.type('+b');
  await equationPanel(page).getByLabel('Group').click();
  await page.keyboard.press('Escape');
  await expect(equationPanel(page)).toBeVisible();
}

test('flow 2: typing in the source after leaving the palette keeps both edits through a rebuild', async ({ page }, testInfo) => {
  await openWithPendingEdit(page);
  await source(page).click();
  await page.keyboard.press('ControlOrMeta+End');
  await page.keyboard.press('ArrowUp');
  await page.keyboard.press('End');
  await page.keyboard.type(' Source tail.');

  await expect(editor(page)).toContainText('Ribbon flow last paragraph. Source tail.');
  await expect(ribbonTab(page, 'Equation')).toHaveCount(0);
  await expect(equationPanel(page)).toHaveCount(0);
  await expect(mathField(page)).toHaveCount(0);
  const typed = await source(page).inputValue();
  expect(typed.split('Inline $a^2+b$ math.').length - 1).toBe(1);
  expect(typed.split('Source tail.').length - 1).toBe(1);
  await page.screenshot({ path: testInfo.outputPath('source-typed.png') });

  await button(page, 'Source').click();
  await expect(editor(page)).toHaveCount(0);
  await button(page, 'Split').click();
  await expect(editor(page).locator('.math-inline .katex')).toBeVisible();
  await expect(editor(page)).toContainText('Source tail.');
  await expect(ribbonTab(page, 'Equation')).toHaveCount(0);
  await expect(source(page)).toHaveValue(typed);
});

test('flow 2: changing group and returning to the equation keeps it open without committing', async ({ page }, testInfo) => {
  await editor(page).locator('.math-inline').click();
  const field = mathField(page);
  await page.keyboard.press('End');
  await page.keyboard.type('+b');
  await equationPanel(page).getByLabel('Group').selectOption('greek');
  await expect(equationPanel(page).getByRole('button', { name: '\\alpha', exact: true })).toBeVisible();

  await field.click();
  await expect(field).toBeFocused();
  await expect(field).toHaveValue('a^2+b');
  await expect(ribbonTab(page, 'Equation')).toHaveAttribute('aria-selected', 'true');
  await expect(editor(page).locator('.math-inline .katex')).toHaveCount(0);
  await page.keyboard.press('End');
  await page.keyboard.type('c');
  await expect(field).toHaveValue('a^2+bc');
  await page.screenshot({ path: testInfo.outputPath('returned-to-field.png') });

  await page.keyboard.press('Enter');
  await expect(mathField(page)).toHaveCount(0);
  await expect(ribbonTab(page, 'Equation')).toHaveCount(0);
  await expect(ribbonTab(page, 'Home')).toHaveAttribute('aria-selected', 'true');
  await expect(source(page)).toHaveValue(/Inline \$a\^2\+bc\$ math\./);
});

test('flow 2: Tab out of an equation commits it, closes the Equation tab and keeps focus in the editor', async ({ page }, testInfo) => {
  await editor(page).locator('.math-inline').click();
  await page.keyboard.press('End');
  await page.keyboard.type('+b');
  await page.keyboard.press('Tab');

  await expect(mathField(page)).toHaveCount(0);
  await expect(ribbonTab(page, 'Equation')).toHaveCount(0);
  await expect(ribbonTab(page, 'Home')).toHaveAttribute('aria-selected', 'true');
  await expect(page.getByRole('tabpanel')).toHaveCount(1);
  await expect(source(page)).toHaveValue(/Inline \$a\^2\+b\$ math\./);
  await page.screenshot({ path: testInfo.outputPath('tabbed-out.png') });
  const focus = await page.evaluate(() => ({
    tag: document.activeElement?.tagName,
    inEditor: !!document.activeElement?.closest?.('.latex-render-visual-editor'),
  }));
  expect(focus.tag, 'focus must not fall back to <body>').not.toBe('BODY');
  expect(focus.inEditor).toBe(true);
});

const narrowLayouts = [
  { width: 1600, split: 0.5 },
  { width: 1280, split: 0.7 },
  { width: 1600, split: 0.85 },
  { width: 800, split: 0.5 },
  { width: 600, split: 0.5 },
];

for (const layout of narrowLayouts) {
  test(`flow 3: every ribbon tab and the collapse toggle stay inside the pane at ${layout.width}px, split ${layout.split}`, async ({ page }, testInfo) => {
    await page.setViewportSize({ width: layout.width, height: 800 });
    if (layout.split !== 0.5) await dragSplitTo(page, layout.split);
    await expect(editor(page)).toBeVisible();

    const idle = await headerGeometry(page);
    await editor(page).locator('.math-inline').click();
    await expect(ribbonTab(page, 'Equation')).toHaveAttribute('aria-selected', 'true');
    const editing = await headerGeometry(page);
    await page.screenshot({ path: testInfo.outputPath('equation-open.png') });
    await writeFile(testInfo.outputPath('geometry.json'), JSON.stringify({ idle, editing }, null, 2));

    for (const c of [...idle, ...editing]) {
      expect.soft(c.inside, `${c.name} ${c.left}-${c.right} inside pane ${c.paneLeft}-${c.paneRight}`).toBe(true);
      expect.soft(c.hittable, `${c.name} receives a click at its centre`).toBe(true);
    }
    await page.keyboard.press('Enter');
    await expect(ribbonTab(page, 'Equation')).toHaveCount(0);
  });
}

test('flow 4: tabbing through the ribbon header in a narrow split never scrolls the editor sideways', async ({ page }, testInfo) => {
  await page.setViewportSize({ width: 1280, height: 800 });
  await dragSplitTo(page, 0.75);
  await expect(editor(page)).toBeVisible();
  expect(await splitScroll(page)).toEqual({ scrollLeft: 0, sourceLeft: 0 });

  await ribbonTab(page, 'View').focus();
  const seen = [];
  for (let i = 0; i < 6; i += 1) {
    await page.keyboard.press('Tab');
    const focused = await page.evaluate(() => document.activeElement?.getAttribute('aria-label') || document.activeElement?.tagName);
    seen.push({ focused, ...(await splitScroll(page)) });
  }
  await page.screenshot({ path: testInfo.outputPath('after-tabbing.png') });
  await writeFile(testInfo.outputPath('tabbing.json'), JSON.stringify(seen, null, 2));
  expect(seen.map((s) => s.focused)).toContain('Zoom In');
  expect(seen.filter((s) => s.scrollLeft !== 0 || s.sourceLeft !== 0)).toEqual([]);
  await expect(source(page)).toHaveValue(SEED);
});

for (const [key, expected] of [['Tab', 'Inline $a^2$X math.'], ['Shift+Tab', 'Inline X$a^2$ math.']]) {
  test(`${key} from an equation places the typing caret on the corresponding side`, async ({ page }) => {
    await editor(page).locator('.math-inline').click();
    await mathField(page).press(key);
    await expect(editor(page)).toBeFocused();
    await page.keyboard.type('X');
    expect(await source(page).inputValue()).toContain(expected);
    await expect(mathField(page)).toHaveCount(0);
    await expect(ribbonTab(page, 'Equation')).toHaveCount(0);
  });
}

test('switching to Source view directly from the Group dropdown cleans up the equation preview', async ({ page }) => {
  await openWithPendingEdit(page);
  await button(page, 'Source').click();
  await expect(editor(page)).toHaveCount(0);
  await expect(page.locator('body > div[style*="position: fixed"] .katex')).toHaveCount(0);
  expect(await source(page).inputValue()).toContain('Inline $a^2+b$ math.');
  await button(page, 'Split').click();
  await expect(ribbonTab(page, 'Equation')).toHaveCount(0);
  await expect(mathField(page)).toHaveCount(0);
  await expect(editor(page).locator('.math-inline .katex')).toBeVisible();
});
