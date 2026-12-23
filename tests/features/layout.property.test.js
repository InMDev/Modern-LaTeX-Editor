import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { pageLayoutEdit, readPageLayout } from '../../src/features/layout/pageLayout';
import { htmlToLatex, latexToHtml } from '../../src/lib/latex';
import { readParagraphFormat, writeParagraphFormat } from '../../src/lib/paragraphFormat';
import { sanitizeEditorHtml } from '../../src/lib/sanitize';

const t = String.raw;
const seed = Number(process.env.LAYOUT_SEED) || 20261222;
const sides = ['left', 'right', 'top', 'bottom'];
const opposite = { left: 'right', right: 'left', top: 'bottom', bottom: 'top' };
// Written out again, so that a wrong number in the presets shows.
const sheets = { letterpaper: [8.5, 11], legalpaper: [8.5, 14], executivepaper: [7.25, 10.5], a4paper: [210 / 25.4, 297 / 25.4],
  a5paper: [148 / 25.4, 210 / 25.4], b5paper: [176 / 25.4, 250 / 25.4], a3paper: [297 / 25.4, 420 / 25.4] };
const perInch = { in: 1, cm: 2.54, mm: 25.4, pt: 72.27, bp: 72 };
const spellings = { margin: sides, hmargin: ['left', 'right'], vmargin: ['top', 'bottom'], left: ['left'], lmargin: ['left'], right: ['right'],
  rmargin: ['right'], top: ['top'], tmargin: ['top'], bottom: ['bottom'], bmargin: ['bottom'] };

const length = fc.record({ inches: fc.integer({ min: 0, max: 200 }).map(n => n / 100), unit: fc.constantFrom(...Object.keys(perInch)) })
  .map(({ inches, unit }) => {
    const text = String(Number((inches * perInch[unit]).toFixed(3)));
    return { text: text + unit, inches: Number(text) / perInch[unit] };
  });
const space = fc.constantFrom('', '', ' ', '  ');
const margin = fc.record({ key: fc.constantFrom(...Object.keys(spellings)), length, before: space, after: space })
  .map(({ key, length, before, after }) => ({ text: `${key}${before}=${after}${length.text}`, covers: spellings[key], inches: length.inches }));
const neutral = fc.constantFrom('headheight=14pt', 'footskip = 1cm', 'marginparwidth=1.75cm', 'nomarginpar', 'showframe').map(text => ({ text, covers: [] }));
const separator = fc.constantFrom(',', ', ', ' , ', ',\n  ', ', % left=9in, {\n  ');
const options = fc.array(fc.tuple(fc.oneof({ weight: 4, arbitrary: margin }, neutral), separator), { maxLength: 5 });
const noise = fc.constantFrom(t`% \geometry{margin=9in}`, t`% \usepackage[left=3in]{geometry} \begin{document}`, t`\usepackage{amsmath, amssymb}`,
  t`\newcommand{\half}[1]{\includegraphics[width=0.5\textwidth]{#1}}`, t`\usepackage[colorlinks=true]{hyperref} % left=2in`,
  t`\setlength{\parskip}{6pt}`, t`\title{50\% of \{it\}}`, '', '   ', t`\pagestyle{empty}`);

const generated = fc.record({
  kind: fc.constantFrom('article', 'report'), classExtra: fc.subarray(['11pt', 'english', 'fleqn']), columns: fc.constantFrom(1, 1, 2),
  paper: fc.constantFrom(null, ...Object.keys(sheets)), paperIn: fc.constantFrom('class', 'geometry'), named: fc.constantFrom('', 'paper=', 'papername = '),
  landscape: fc.boolean(), turnedIn: fc.constantFrom('class', 'geometry'), custom: fc.option(fc.tuple(length, length), { freq: 4 }),
  form: fc.constantFrom('none', 'package', 'command', 'both'), first: options, second: options,
  spacing: fc.constantFrom(null, [t`\linespread{ 1.25 }`, 1.25], [t`\linespread{.9}`, 0.9], ['\\usepackage{setspace}\n\\setstretch{1.5}', 1.5], [t`\usepackage[doublespacing]{setspace}`, 1.667, 1.618]),
  lines: fc.array(noise, { minLength: 4, maxLength: 4 }), crlf: fc.boolean(),
});

// Builds the source together with what it means: an option given later wins.
function build(spec) {
  const geometry = spec.form !== 'none';
  const custom = geometry && spec.custom && !spec.landscape;
  const paper = custom || (spec.paper === 'a3paper' && !geometry) ? null : spec.paper;
  const inClass = [...(spec.classExtra), ...(spec.columns === 2 ? ['twocolumn'] : [])];
  const page = [];
  if (paper) (geometry && spec.paperIn === 'geometry' ? page : inClass).push(geometry && spec.paperIn === 'geometry' ? spec.named + paper : paper);
  if (spec.landscape) (geometry && spec.turnedIn === 'geometry' ? page : inClass).push('landscape');
  let [width, height] = sheets[paper ?? 'letterpaper'];
  if (custom) {
    // Never square: such a page has no orientation to change.
    [width, height] = spec.custom.map(({ inches }, i) => Number((6 + 0.001 * i + inches).toFixed(2 + i)));
    page.push(`paperwidth=${width}in`, `paperheight =${height}in`);
  } else if (spec.landscape) [width, height] = [height, width];
  const margins = {};
  const used = spec.form === 'package' ? [spec.first] : spec.form === 'command' ? [spec.second] : geometry ? [spec.first, spec.second] : [];
  for (const [option] of used.flat()) for (const side of option.covers) margins[side] = option.inches;
  const list = (items, lead = []) => {
    const parts = [...lead.map(text => [{ text }, ',']), ...items];
    return parts.map(([option, comma], i) => option.text + (i < parts.length - 1 ? comma : '')).join('');
  };
  const eol = spec.crlf ? '\r\n' : '\n';
  const lines = [
    '% first line', t`\documentclass${inClass.length ? `[${inClass.join(', ')}]` : ''}{${spec.kind}}`, spec.lines[0],
    ...(spec.form === 'none' ? [] : spec.form === 'command' ? [t`\usepackage{geometry}`] : [t`\usepackage[${list(spec.first, page)}]{geometry}`]), spec.lines[1],
    ...(spec.form === 'command' ? [t`\geometry{${list(spec.second, page)}}`] : spec.form === 'both' ? [t`\geometry{${list(spec.second)}}`] : []), spec.lines[2],
    ...(spec.spacing ? [spec.spacing[0]] : []), spec.lines[3],
  ];
  const body = [t`\begin{document}`, t`Body \textbf{text} left=1in % \linespread{3}`, '', t`\end{document}`, 'trailer'].join(eol);
  const source = lines.join('\n').replaceAll('\n', eol) + eol + body;
  return { source, body, width, height, margins, spacing: spec.classExtra.includes('11pt') && spec.spacing?.[2] || (spec.spacing?.[1] ?? 1), columns: spec.columns,
    comments: used.flatMap(list => list.slice(0, -1)).filter(([, comma]) => comma.includes('%')).length };
}

const apply = (source, patch) => {
  const edit = pageLayoutEdit(source, readPageLayout(source), patch);
  return edit ? source.slice(0, edit.start) + edit.text + source.slice(edit.end) : source;
};

// Everything except the commands that hold the page setup, and except the options and values inside them.
const elsewhere = source => source.split(/\r\n|\n/).map(line => line.trim()).join('\n')
  .replace(/^\\documentclass\s*(?:\[[^\]]*\])?/m, '\\documentclass')
  .replace(/^\\usepackage(?:\[[^\]]*\])?\{geometry\}\n?/gm, '').replace(/^\\geometry\{(?:[^{}%]|%[^\n]*)*\}\n?/gm, '')
  .replace(/^\\(?:linespread|setstretch)\{[^{}]*\}\n?/gm, '');

const wish = fc.record({
  margins: fc.uniqueArray(fc.constantFrom(...sides), { maxLength: 4 }), share: fc.array(fc.integer({ min: 0, max: 100 }), { minLength: 4, maxLength: 4 }),
  spacing: fc.option(fc.integer({ min: 50, max: 300 }).map(n => n / 100)), columns: fc.option(fc.constantFrom(1, 2)),
  paper: fc.option(fc.constantFrom('custom', ...Object.keys(sheets)), { freq: 2 }), landscape: fc.option(fc.boolean(), { freq: 2 }),
  size: fc.tuple(fc.integer({ min: 100, max: 3000 }), fc.integer({ min: 100, max: 3000 })).map(size => size.map(n => n / 100)),
});

// A patch that fits the page it will give.
function patchFor(now, { margins, share, spacing, columns, paper, landscape, size }) {
  const patch = { ...(spacing && { spacing }), ...(columns && { columns }), ...(paper && { paper }) };
  let { width, height } = now;
  if (paper === 'custom') {
    [width, height] = size;
    Object.assign(patch, { width, height });
  }
  else {
    if (landscape !== null) patch.landscape = landscape;
    if (paper) [width, height] = sheets[paper];
    if ((landscape ?? now.landscape) !== width > height) [width, height] = [height, width];
  }
  // A new sheet moves the other margins, and so do the columns of the class, so set both sides of a pair.
  const resized = paper || landscape !== null || (columns && columns !== now.columns);
  const chosen = resized ? sides.filter(side => margins.includes(side) || margins.includes(opposite[side])) : margins;
  for (const side of chosen) {
    const room = (side === 'left' || side === 'right' ? width : height) - 1 - (patch[opposite[side]] ?? (resized ? 0 : now[opposite[side]]));
    patch[side] = Math.max(0, Math.floor(share[sides.indexOf(side)] * room) / 100);
  }
  return { patch, width, height };
}

describe('page setup in generated preambles', () => {
  it('reads what the options mean, whatever their spelling', () => {
    fc.assert(fc.property(generated, spec => {
      const model = build(spec);
      const page = readPageLayout(model.source);
      expect(page).not.toBeNull();
      expect(page).toMatchObject({ columns: model.columns, spacing: model.spacing, landscape: model.width > model.height });
      expect(page.width).toBeCloseTo(model.width, 4);
      expect(page.height).toBeCloseTo(model.height, 4);
      for (const [side, value] of Object.entries(model.margins)) expect(page[side], side).toBeCloseTo(value, 4);
    }), { seed, numRuns: 500 });
  });

  it('gives back every patch, keeps the rest byte for byte, and has nothing to do the second time', () => {
    let edits = 0;
    fc.assert(fc.property(generated, fc.array(wish, { minLength: 1, maxLength: 5 }), (spec, wishes) => {
      const model = build(spec);
      let { source } = model;
      const eol = spec.crlf ? '\r\n' : '\n';
      for (const item of wishes) {
        const before = readPageLayout(source);
        const { patch, width, height } = patchFor(before, item);
        const next = apply(source, patch);
        const page = readPageLayout(next);
        const context = JSON.stringify(patch) + '\n' + source + '\n=>\n' + next;
        expect(page, context).not.toBeNull();
        const { landscape, ...exact } = patch;
        for (const [field, value] of Object.entries(exact)) {
          if (typeof value === 'number') expect(page[field], field + ' ' + context).toBeCloseTo(value, 4);
          else expect(page[field], field + ' ' + context).toBe(value);
        }
        expect(page.width, context).toBeCloseTo(width, 4);
        expect(page.height, context).toBeCloseTo(height, 4);
        // Unless the sheet changes, nothing moves that was not asked for. Class margins do follow the columns.
        if (!patch.paper && landscape === undefined && before.columns === page.columns) {
          for (const field of [...sides, 'spacing']) if (!(field in patch)) expect(page[field], field + ' ' + context).toBeCloseTo(before[field], 4);
        }
        expect(next.endsWith(model.body), context).toBe(true);
        expect(elsewhere(next), context).toBe(elsewhere(source));
        expect(next.split('% left=9in, {').length - 1, context).toBe(model.comments);
        expect(next.replaceAll(eol, ''), context).not.toMatch(spec.crlf ? /[\r\n]/ : /\r/);
        expect(pageLayoutEdit(next, page, patch), context).toBeNull();
        if (next !== source) edits += 1;
        source = next;
      }
    }), { seed, numRuns: 500 });
    expect(edits).toBeGreaterThan(600);
  }, 20000);

  it('refuses a patch with any value out of range, also next to good values', () => {
    const bad = fc.oneof(
      fc.tuple(fc.constantFrom(...sides), fc.oneof(fc.double({ min: -50, max: -0.001, noNaN: true }), fc.constantFrom(NaN, Infinity, -Infinity, '1', null)))
        .map(([side, value]) => () => ({ [side]: value })),
      fc.tuple(fc.constantFrom(...sides), fc.double({ min: 0.011, max: 90, noNaN: true })).map(([side, over]) => page =>
        ({ [side]: (side === 'left' || side === 'right' ? page.width : page.height) - 1 - page[opposite[side]] + over })),
      fc.oneof(fc.double({ min: -9, max: 0.499, noNaN: true }), fc.double({ min: 3.001, max: 99, noNaN: true })).map(spacing => () => ({ spacing })),
      fc.constantFrom(0, 3, 1.5, -1).map(columns => () => ({ columns })),
      fc.constantFrom([0.99, 5], [5, 0.5], [200.1, 5], [5, -5], [5, NaN]).map(([width, height]) => () => ({ paper: 'custom', width, height })),
    );
    fc.assert(fc.property(generated, bad, fc.constantFrom({}, { spacing: 2 }), (spec, wrong, good) => {
      const { source } = build(spec);
      const page = readPageLayout(source);
      const patch = { ...good, ...wrong(page) };
      expect(pageLayoutEdit(source, page, patch), JSON.stringify(patch) + '\n' + source).toBeNull();
    }), { seed, numRuns: 500 });
  });
});

describe('paragraph formats', () => {
  const page = html => Object.assign(document.createElement('div'), { innerHTML: sanitizeEditorHtml(html) });
  const block = (root, word) => [...root.querySelectorAll('p, h1, h2, h3, li, blockquote')].filter(element => element.textContent.includes(word)).at(-1);
  const inches = fc.integer({ min: -100, max: 800 }).map(n => n / 100);
  const points = fc.integer({ min: 0, max: 5000 }).map(n => n / 10);
  const field = value => fc.option(value, { nil: null, freq: 4 });
  const change = fc.record({ target: fc.nat(), patch: fc.record({ left: field(inches), right: field(inches), firstLine: field(inches), before: field(points), after: field(points) }, { requiredKeys: [] }) });
  const tags = fc.array(fc.constantFrom('p', 'p', 'h1', 'h2', 'li', 'blockquote'), { minLength: 1, maxLength: 4 });

  it('come back from LaTeX after any order of changes, and the LaTeX settles at once', () => {
    let changes = 0;
    fc.assert(fc.property(tags, fc.array(change, { minLength: 1, maxLength: 6 }), (kinds, steps) => {
      let root = page(kinds.map((tag, i) => tag === 'li' ? `<ul><li>W${i}W text</li></ul>` : `<${tag}>W${i}W text</${tag}>`).join(''));
      const model = kinds.map(() => ({ left: null, right: null, firstLine: null, before: null, after: null }));
      for (const { target, patch } of steps) {
        const at = target % kinds.length;
        writeParagraphFormat(block(root, `W${at}W`), patch);
        Object.assign(model[at], patch);
        // An indent of zero is the default; a heading starts its own first line.
        for (const side of ['left', 'right']) model[at][side] ||= null;
        if (/^h/.test(kinds[at])) model[at].firstLine = null;
        const saved = htmlToLatex(root);
        root = page(latexToHtml(saved));
        expect(htmlToLatex(root)).toBe(saved);
        expect(root.textContent.match(/W\d+W/g)).toEqual(kinds.map((_, i) => `W${i}W`));
        kinds.forEach((_, i) => {
          const actual = readParagraphFormat(block(root, `W${i}W`));
          for (const [name, value] of Object.entries(model[i])) {
            const context = `W${i}W ${name}\n${saved}`;
            if (value === null) expect(actual[name], context).toBeNull();
            else expect(actual[name], context).toBeCloseTo(value, 2);
          }
        });
        changes += 1;
      }
    }), { seed, numRuns: 250 });
    expect(changes).toBeGreaterThan(500);
  }, 20000);
});

const page = source => Object.assign(document.createElement('div'), { innerHTML: sanitizeEditorHtml(latexToHtml(source)) });

describe('\\hspace and \\vspace', () => {
  const size = fc.oneof(fc.constantFrom(t`\fill`, t`\baselineskip`, t`-0.5\parindent`, t`\stretch{1}`, t`\dimexpr 1in-2pt\relax`),
    fc.tuple(fc.integer({ min: -90, max: 90 }), fc.constantFrom('pt', 'in', 'cm', 'mm', 'em', 'ex')).map(([n, unit]) => n / 10 + unit));
  const command = fc.tuple(fc.constantFrom('hspace', 'vspace'), fc.constantFrom('', '*'), size).map(([name, star, length]) => ({ name, text: `\\${name}${star}{${length}}` }));

  it('show in the page and survive an edit next to them, whatever their length', () => {
    fc.assert(fc.property(fc.array(command, { minLength: 1, maxLength: 4 }), commands => {
      const root = page(commands.map(({ name, text }, i) => name === 'hspace' ? `One${i} ${text} two${i}` : `One${i}\n\n${text}\n\ntwo${i}`).join('\n\n'));
      expect(root.querySelectorAll('[contenteditable="false"]')).toHaveLength(commands.length);
      root.querySelector('p').prepend('Edited ');
      const saved = htmlToLatex(root);
      expect(saved.match(/\\[hv]space\*?\{(?:[^{}]|\{[^{}]*\})*\}/g)).toEqual(commands.map(({ text }) => text));
      expect(saved.match(/(?:One|two)\d/g)).toEqual(commands.flatMap((_, i) => [`One${i}`, `two${i}`]));
      expect(saved.startsWith('Edited One0')).toBe(true);
    }), { seed, numRuns: 200 });
  });
});

describe('formatted text beside other LaTeX', () => {
  it.each([
    ['an indented paragraph after a label', t`\label{a}` + '\n\n' + t`{\leftskip=0.5in\relax` + '\nText\n' + t`\par}`],
    ['resized text after the arguments of a command', t`\mymark{a}{b}{\fontsize{10.5pt}{12.6pt}\selectfont Text}`],
    ['a heading that opens a list after another heading', t`\section{One}` + '\n\n' + t`\begin{itemize}` + '\n  ' + t`\item {\relax\global\csname @nobreakfalse\endcsname` + '\n'
      + t`\subsection{Text}` + '\n' + t`\par}` + '\n' + t`\end{itemize}`],
    ['a run-in heading in a quote', t`\begin{quote}` + '\n' + t`{\relax\global\csname @newlistfalse\endcsname` + '\n' + t`\paragraph{Text}\leavevmode` + '\n' + t`\par}` + '\n' + t`\end{quote}`],
    ['a protected note in a heading', t`\section{Text \protect\footnote{Note}}`],
  ])('%s stays editable and exact', (_, source) => {
    const root = page(source);
    const text = document.createTreeWalker(root, NodeFilter.SHOW_TEXT, node => /^Text/.test(node.data.trim()) ? NodeFilter.FILTER_ACCEPT : NodeFilter.FILTER_SKIP).nextNode();
    expect(text.parentElement.closest('textarea, [contenteditable="false"]')).toBeNull();
    expect(htmlToLatex(root)).toBe(source);
  });

  it('protects a note that moves into a heading', () => {
    const root = page(t`Text \footnote{Note}`);
    const heading = document.createElement('h2');
    heading.append(...root.querySelector('p').childNodes);
    root.querySelector('p').replaceWith(heading);
    expect(htmlToLatex(root)).toBe(t`\subsection{Text \protect\footnote{Note}}`);
  });

  it('keeps the space at the start of resized text', () => {
    expect(htmlToLatex('<p>One<span style="font-size: 14px"> two</span></p>')).toBe(t`One {\fontsize{10.5pt}{12.6pt}\selectfont two}`);
  });
});
