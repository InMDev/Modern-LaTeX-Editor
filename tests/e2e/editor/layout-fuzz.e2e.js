import { expect, test } from '@playwright/test';
import { readFile } from 'node:fs/promises';
import { blockExternalRequests } from '../../support/documentJourney';
import { choose, layoutPanel, openLayout } from '../../support/layoutTab';
import { pdfLines } from '../../support/pdf';
import { editor, rebuildVisual, source } from '../../support/wysiwygInsert';

const t = String.raw;
const seeds = process.env.LAYOUT_FUZZ_SEEDS?.split(',').map(Number) ?? [11, 22, 33];
const pdfSeeds = process.env.LAYOUT_FUZZ_PDF_SEEDS?.split(',').map(Number) ?? [5, 201, 202];
const steps = Number(process.env.LAYOUT_FUZZ_STEPS) || 14;
const letters = 'bcdghkmnprstvwxz';
const WORD = /Q[bcdghkmnprstvwxz]{3}/g;

test.use({ viewport: { width: 1800, height: 1000 }, actionTimeout: 10_000 });
test.beforeEach(async ({ page, context, baseURL }) => {
  await blockExternalRequests(page, context, baseURL);
  await page.goto(new URL('?mode=document', baseURL).href);
});

// mulberry32
function random(seed) {
  const next = () => {
    seed = (seed + 0x6D2B79F5) | 0;
    let x = Math.imul(seed ^ (seed >>> 15), 1 | seed);
    x = (x + Math.imul(x ^ (x >>> 7), 61 | x)) ^ x;
    return ((x ^ (x >>> 14)) >>> 0) / 2 ** 32;
  };
  const below = n => Math.floor(next() * n);
  return { below, pick: list => list[below(list.length)], chance: share => next() < share };
}

// A document of words that each occur once, and the pieces of LaTeX in it that no command of the editor may touch.
function generate({ below, pick, chance }) {
  const kept = [];
  let count = 0;
  const word = () => {
    const n = count++ * 7 % 4096;
    return 'Q' + letters[n >> 8] + letters[(n >> 4) & 15] + letters[n & 15];
  };
  const keep = text => { kept.push(text); return text; };
  const custom = () => keep(pick([
    () => t`\textsc{${word()}}`, () => t`\mymark{${word()}}{a_b}`, () => t`\label{key:${count++}}`, () => t`{\sffamily ${word()}}`, () => t`\hspace{${1 + below(9)}mm}`,
    () => t`$x_{${count++}} \le \frac{1}{2}$`, () => t`\verb|${word()} \x{|`, () => t`\footnote{${word()} note}`, () => t`\ref{key:${count++}}`,
  ])());
  const line = () => Array.from({ length: 2 + below(4) }, () => chance(0.25) ? custom() : chance(0.15) ? t`\textbf{${word()}}` : word()).join(' ');
  const text = () => word() + ' ' + line();
  const items = () => Array.from({ length: 2 + below(2) }, () => t`\item ` + text()).join('\n');
  const heading = () => pick([t`\section`, t`\subsection`, t`\subsubsection`]) + `{${word()} ${word()}}`;
  const block = () => pick([
    text, text, text, heading,
    () => t`\begin{itemize}` + '\n' + items() + '\n' + t`\end{itemize}`,
    () => t`\begin{enumerate}` + '\n' + items() + '\n' + t`\end{enumerate}`,
    () => t`\begin{quote}` + '\n' + text() + '\n' + t`\end{quote}`,
    () => t`\begin{center}` + '\n' + text() + '\n' + t`\end{center}`,
    () => keep(t`\begin{lstlisting}` + `\n${word()} = \\par;\n` + t`\end{lstlisting}`),
    () => keep(t`\[` + `\na_{${count++}} = \\sum_{i=1}^{n} i\n` + t`\]`),
    () => keep(t`\begin{tabular}{lr}` + `\n${word()} & ${word()} \\\\\n` + t`\end{tabular}`),
    () => keep(t`\vspace{${1 + below(20)}pt}`),
    () => keep(t`\begin{claim}` + `\n${word()} holds.\n` + t`\end{claim}`),
    () => keep(`% ${word()} {remark}`) + '\n' + text(),
    () => t`\begin{multicols}{2}` + `\n${text()}\n\n${text()}\n` + t`\end{multicols}`,
  ])();
  const body = [text(), text(), ...Array.from({ length: 6 + below(4) }, block), text(), text()].join('\n\n');
  const preamble = [t`\documentclass{article}`, t`\usepackage{multicol,listings}`, ...(chance(0.5) ? [t`\usepackage[margin=1in]{geometry} % keep me`] : []),
    t`\newtheorem{claim}{Claim}`, t`\newcommand{\mymark}[2]{#1}`];
  return { source: [...preamble, t`\begin{document}`, body, t`\end{document}`, '% trailer'].join('\n'), kept, preamble: preamble.slice(-2) };
}

// Each visible word with what a reader sees of it. Words inside source fields and other widgets are checked in the source.
const view = page => editor(page).evaluate((root, pattern) => {
  const seen = [];
  const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
  while (walker.nextNode()) {
    const element = walker.currentNode.parentElement;
    if (element.closest('[contenteditable="false"], textarea')) continue;
    for (const [word] of walker.currentNode.data.matchAll(new RegExp(pattern, 'g'))) {
      const css = getComputedStyle(element);
      const path = [];
      let [left, right, underline] = [0, 0, false];
      let block = null;
      let align = '';
      for (let at = element; at !== root; at = at.parentElement) {
        const style = getComputedStyle(at);
        if (/^(H[1-4]|LI|UL|OL|BLOCKQUOTE)$/.test(at.tagName)) path.unshift(at.tagName);
        if (at.matches('.texure-columns')) path.unshift('columns ' + style.columnCount);
        align ||= at.style.textAlign;
        underline ||= style.textDecorationLine.includes('underline');
        if (style.display !== 'inline') {
          block ??= style;
          left += parseFloat(style.marginLeft) + parseFloat(style.paddingLeft);
          right += parseFloat(style.marginRight) + parseFloat(style.paddingRight);
        }
      }
      seen.push([word, path.join('>'), align, 'left ' + left.toFixed(0), 'right ' + right.toFixed(0),
        'first ' + parseFloat((block ?? css).textIndent).toFixed(0), css.fontSize, Number(css.fontWeight) >= 600 ? 'bold' : '', css.fontStyle, underline ? 'underline' : ''].join(' | '));
    }
  }
  return seen;
}, WORD.source);

const painted = page => page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))));

function select(page, from, to = null) {
  return editor(page).evaluate((root, [first, last]) => {
    root.focus();
    const find = word => {
      const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
      while (walker.nextNode()) {
        const at = walker.currentNode.data.indexOf(word);
        if (at >= 0 && !walker.currentNode.parentElement.closest('[contenteditable="false"], textarea')) return [walker.currentNode, at];
      }
      throw new Error('Not on the page: ' + word);
    };
    const [node, at] = find(first);
    if (last) {
      const [end, offset] = find(last);
      getSelection().setBaseAndExtent(node, at, end, offset + last.length);
    } else getSelection().collapse(node, at + first.length);
  }, [from, to]);
}

const home = page => page.getByRole('tabpanel', { name: 'Home' });
const button = name => async page => {
  await page.getByRole('tab', { name: 'Home', exact: true }).click();
  await home(page).getByRole('button', { name, exact: true }).click();
};
const menu = (name, item) => async page => { await openLayout(page); await choose(page, name, item); };
const type = (name, value) => async page => {
  await openLayout(page);
  const field = layoutPanel(page).getByRole('spinbutton', { name, exact: true });
  await field.fill(value);
  await field.press('Tab');
};
const ruler = (name, key, times) => async page => {
  const marker = page.getByRole('slider', { name, exact: true });
  await marker.focus();
  for (let i = 0; i < times; i++) await marker.press(key);
};

const style = item => async page => {
  await button('Heading Styles')(page);
  await page.getByRole('menuitem', { name: new RegExp('^' + item) }).click();
};
const operations = { type, menu, ruler, button, style, break: item => menu('Breaks', item) };

function operation({ below, pick, chance }) {
  const caret = chance(0.4);
  const [name, ...args] = pick([
    () => ['type', pick(['Indent left (in)', 'Indent right (in)']), String(below(30) / 20)],
    () => ['type', pick(['Spacing before (pt)', 'Spacing after (pt)']), pick(['', '0', '6', '14.5', '1 cm'])],
    () => ['menu', 'First line', pick(['None', 'First line', 'Hanging'])],
    () => ['menu', 'Line spacing', pick(['1.0', '1.15', '2.0'])],
    () => ['menu', ...pick([['Margins', 'Narrow'], ['Margins', 'Moderate'], ['Orientation', 'Landscape'], ['Orientation', 'Portrait'], ['Size', 'A4'], ['Size', 'Legal']])],
    () => ['menu', 'Columns', pick(['One', 'Two', 'Three'])],
    () => ['break', pick(['Page break', 'Clear page'])],
    () => ['ruler', pick(['Left indent', 'Right indent', 'First line indent', 'Hanging indent']), pick(['ArrowRight', 'ArrowLeft', 'PageUp']), 1 + below(3)],
    () => ['ruler', pick(['Left', 'Right', 'Top', 'Bottom']) + ' margin ruler', pick(['ArrowRight', 'ArrowLeft', 'ArrowUp']), 1 + below(3)],
    () => ['button', pick(['Bold', 'Italic', 'Underline', 'Increase font size (1px)'])],
    () => ['button', pick(['Align Left', 'Align Center', 'Align Right', 'Justify'])],
    () => ['button', pick(['Bullet List', 'Numbered List'])],
    () => ['button', pick(['Increase Indent', 'Decrease Indent'])],
    () => ['style', pick(['Normal', 'Heading 1', 'Heading 2', 'Heading 3'])],
  ])();
  return { label: [name, ...args].join(' '), run: operations[name](...args), caret: caret || name === 'break', span: 1 + below(3) };
}

const noEdit = page => editor(page).evaluate(root => root.dispatchEvent(new InputEvent('input', { bubbles: true })));

async function exportPdf(page, path, context = '') {
  await page.getByRole('button', { name: 'File menu' }).click();
  const failed = page.waitForEvent('dialog').then(async dialog => {
    const reason = dialog.message();
    await dialog.dismiss();
    throw new Error(reason + '\n' + context);
  });
  const downloaded = page.waitForEvent('download', { timeout: 120_000 });
  await page.getByRole('menuitem', { name: /^Export PDF/ }).click();
  await (await Promise.race([downloaded, failed])).saveAs(path);
  return pdfLines(await readFile(path)).map(line => line.text).join(' ');
}

const tex = page => source(page).inputValue();
const wordsOf = text => text.match(WORD) ?? [];

// Runs random operations. `check` sees the page after each one and gives back the source.
async function play(page, seed, check) {
  const rng = random(seed);
  const document = generate(rng);
  const log = [];
  await source(page).fill(document.source);
  await expect(editor(page)).toContainText(wordsOf(document.source)[0]);
  const visible = (await view(page)).map(item => item.slice(0, 4));
  expect(visible.length).toBeGreaterThan(8);
  const run = { document, visible, about: () => `seed ${seed}\n${log.join('\n')}\n` };
  await noEdit(page);
  let saved = await check(run);
  let changed = 0;
  for (let step = 0; step < steps; step++) {
    const { label, run: act, caret, span } = operation(rng);
    let at = rng.below(visible.length);
    // Known limit: a break inside a list item or a quote leaves one block on the page, which a rebuild splits into paragraphs.
    if (label.startsWith('break')) {
      const free = (await view(page)).flatMap((item, i) => /LI|BLOCKQUOTE/.test(item) ? [] : i);
      at = free[at % free.length];
    }
    const to = visible[Math.min(visible.length - 1, at + span - 1)];
    log.push(`${step + 1}. ${label} at ${visible[at]}${caret ? '' : ' to ' + to}`);
    await select(page, visible[at], caret ? null : to);
    await act(page);
    const next = await check(run);
    if (next !== saved) changed += 1;
    saved = next;
  }
  expect(changed, run.about()).toBeGreaterThan(steps / 3);
  return { ...run, saved };
}

for (const seed of seeds) {
  test(`random layout and formatting keeps every word, all LaTeX and the page itself, seed ${seed}`, async ({ page }) => {
    test.setTimeout(120_000);
    await play(page, seed, async ({ document, visible, about }) => {
      await painted(page);
      const saved = await tex(page);
      const context = about() + saved;
      expect(wordsOf(saved), context).toEqual(wordsOf(document.source));
      let from = 0;
      for (const piece of document.kept) {
        const at = saved.indexOf(piece, from);
        expect(at, `${piece} after ${from}\n${context}`).toBeGreaterThanOrEqual(0);
        from = at + piece.length;
      }
      for (const text of document.preamble) expect(saved, context).toContain(text + '\n');
      expect(saved.endsWith('\n% trailer'), context).toBe(true);
      const shown = await view(page);
      expect(shown.map(item => item.slice(0, 4)), context).toEqual(visible);
      await rebuildVisual(page);
      await expect(source(page), context).toHaveValue(saved);
      expect(await view(page), context).toEqual(shown);
      await noEdit(page);
      await painted(page);
      expect(await tex(page), context).toBe(saved);
      return saved;
    });
  });
}

for (const seed of pdfSeeds) {
  test(`the PDF after random layout and formatting has every word, seed ${seed}`, async ({ page }, info) => {
    test.setTimeout(180_000);
    const { document, about, saved } = await play(page, seed, async ({ document: { source: original }, about }) => {
      await painted(page);
      const now = await tex(page);
      expect(wordsOf(now), about() + now).toEqual(wordsOf(original));
      return now;
    });
    const pdf = await exportPdf(page, info.outputPath('fuzz.pdf'), about() + saved);
    const comments = [...document.source.matchAll(/^% (Q\w{3})/gm)].map(match => match[1]);
    // Notes print at the foot of the page, so the order is that of the page and not of the source.
    expect([...new Set(wordsOf(pdf))].sort(), about() + saved).toEqual(wordsOf(document.source).filter(word => !comments.includes(word)).sort());
  });
}

const write = async (page, body, shown = 'Alpha') => {
  await source(page).fill(`\\documentclass{article}\n\\begin{document}\n${body}\n\\end{document}`);
  await expect(editor(page)).toContainText(shown);
};
const heading = style('Heading 3');

for (const [kind, before] of [['a note', t`\footnote{Note}`], ['a reference', t`\ref{key}`], ['an equation', '$x$']]) {
  test(`a heading style keeps the bold text after ${kind}`, async ({ page }) => {
    await write(page, `Alpha ${before} \\textbf{Bravo}`);
    await select(page, 'Bravo');
    await heading(page);
    await expect(source(page)).toHaveValue(/\\subsubsection/);
    await expect(source(page)).toHaveValue(/Alpha[\s\S]*Bravo/);
  });
}

test('a heading style is refused for text with a verb command', async ({ page }) => {
  await write(page, 'Alpha \\verb|x{| Bravo\n\nCharlie');
  const before = await tex(page);
  await select(page, 'Bravo', 'Charlie');
  const [dialog] = await Promise.all([page.waitForEvent('dialog').then(async shown => { await shown.accept(); return shown; }), heading(page)]);
  expect(dialog.message()).toContain('inside a heading');
  expect(await tex(page)).toBe(before);
  await expect(editor(page).getByRole('heading')).toHaveCount(0);
});

test('a heading style over two paragraphs in columns keeps them and their references apart', async ({ page }) => {
  await write(page, t`\begin{multicols}{2}` + '\n' + t`Alpha \ref{one} \textbf{Bravo}` + '\n\n' + t`Charlie \ref{two} Delta` + '\n' + t`\end{multicols}`);
  await select(page, 'Bravo', 'Charlie');
  await heading(page);
  await expect(source(page)).toHaveValue(/\\subsubsection\{Alpha \\ref\{one\} \\textbf\{Bravo\}\}\s+\\subsubsection\{Charlie \\ref\{two\} Delta\}/);
});

test('a list item with a note still builds a PDF as a heading', async ({ page }, info) => {
  test.setTimeout(120_000);
  await write(page, t`\begin{itemize}` + '\n' + t`\item Alpha \footnote{Note} Bravo` + '\n' + t`\end{itemize}` + '\n\nCharlie');
  await select(page, 'Alpha');
  await heading(page);
  await expect(source(page)).toHaveValue(/\\subsubsection/);
  expect(await exportPdf(page, info.outputPath('note.pdf'))).toMatch(/Alpha[\s\S]*Charlie/);
});

test('a centered heading right after another heading still builds a PDF', async ({ page }, info) => {
  test.setTimeout(120_000);
  await write(page, t`\section{Alpha}` + '\n\n' + t`\subsection{Bravo}` + '\n\nCharlie');
  await select(page, 'Bravo');
  await button('Align Center')(page);
  await expect(source(page)).toHaveValue(/\\begin\{center\}/);
  expect(await exportPdf(page, info.outputPath('centered.pdf'), await tex(page))).toMatch(/Alpha[\s\S]*Bravo[\s\S]*Charlie/);
});

test('a list in a quote does not repeat the citation at its end', async ({ page }) => {
  await write(page, t`\begin{quote}` + '\n' + t`Alpha \cite{key}` + '\n' + t`\end{quote}`);
  await select(page, 'Alpha');
  await button('Bullet List')(page);
  await expect(source(page)).toHaveValue(/\\item Alpha/);
  expect((await tex(page)).split(t`\cite{key}`)).toHaveLength(2);
});

test('a list across a code block keeps the order of the text', async ({ page }) => {
  await write(page, 'Alpha\n\n' + t`\begin{lstlisting}` + '\ncode\n' + t`\end{lstlisting}` + '\n\nBravo');
  await select(page, 'Alpha', 'Bravo');
  await button('Numbered List')(page);
  await expect(source(page)).toHaveValue(/\\item/);
  expect((await tex(page)).match(/Alpha|code|Bravo/g)).toEqual(['Alpha', 'code', 'Bravo']);
});

test('an indented paragraph after a label stays editable when the page is rebuilt', async ({ page }) => {
  await write(page, t`\section{One}\label{sec:one}` + '\n\nAlpha text');
  await select(page, 'Alpha');
  await button('Increase Indent')(page);
  await expect(source(page)).toHaveValue(/\\leftskip/);
  await rebuildVisual(page);
  await select(page, 'Alpha');
  await page.keyboard.type('!');
  await expect(source(page)).toHaveValue(/Alpha! text/);
});

test('aligning a selection across a locked table adds no empty environment', async ({ page }) => {
  await write(page, 'Alpha\n\n' + t`\begin{tabular}{l}` + '\nCell\n' + t`\end{tabular}` + '\n\nBravo');
  await select(page, 'Alpha', 'Bravo');
  await button('Align Right')(page);
  await expect(source(page)).toHaveValue(/\\begin\{flushright\}\s+Alpha/);
  expect(await tex(page)).not.toMatch(/\\begin\{(\w+)\}\s*\\end\{\1\}/);
});

test('an indent moves a quote as far on the page as it does after a rebuild', async ({ page }) => {
  await write(page, t`\begin{quote}` + '\nAlpha text\n' + t`\end{quote}`);
  await select(page, 'Alpha');
  // The space to the right of the quote, from every block around the text.
  const space = () => editor(page).evaluate(root => {
    let at = document.createTreeWalker(root.querySelector('blockquote'), NodeFilter.SHOW_TEXT).nextNode().parentElement;
    let total = 0;
    for (; at !== root; at = at.parentElement) total += parseFloat(getComputedStyle(at).marginRight) + parseFloat(getComputedStyle(at).paddingRight);
    return Math.round(total);
  });
  const before = await space();
  await type('Indent right (in)', '0.5')(page);
  await expect(source(page)).toHaveValue(/\\rightskip=0.5in/);
  const moved = await space() - before;
  await rebuildVisual(page);
  expect([moved, await space() - before]).toEqual([48, 48]);
});
