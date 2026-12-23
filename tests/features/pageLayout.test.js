import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { changesPageLayout, marginLimit, readPageLayout, sides, pageLayoutEdit } from '../../src/features/layout/pageLayout';
import { papers, sameMargins } from '../../src/features/layout/presets';

const t = String.raw;
const body = t`\begin{document}
  untouched \textbf{body} % keep
\end{document}
tail`;
const doc = (preamble = '', content = body) => t`\documentclass{article}` + '\n' + preamble + '\n' + content;
const classed = (options, preamble = '') => t`\documentclass[${options}]{article}` + '\n' + preamble + '\n' + body;
function write(source, ...patches) {
  for (const patch of patches) {
    const edit = pageLayoutEdit(source, readPageLayout(source), patch);
    if (edit) source = source.slice(0, edit.start) + edit.text + source.slice(edit.end);
  }
  return source;
}
const pick = (source, fields) => {
  const layout = readPageLayout(source);
  return Object.fromEntries(fields.map(field => [field, layout[field]]));
};
const values = source => pick(source, [...sides, 'spacing']);
const margins = source => sides.map(side => readPageLayout(source)[side]);
const configured = doc(t`\usepackage[margin=1in]{geometry}`);
const close = (actual, expected) => expected.forEach((value, i) => expect(actual[i]).toBeCloseTo(value, 3));

it('reads standard class and geometry lengths and edits exactly one source range', () => {
  const source = doc(t`% \geometry{margin=9in}
\newcommand{\foo}{hello}
\usepackage[a4paper,hmargin=2.54cm, vmargin=25.4mm]{geometry}
\geometry{ left =  36bp  } % keep
\linespread{ 1.25 }`).replaceAll('\n', '\r\n');
  const layout = readPageLayout(source);
  expect(layout).toMatchObject({ paper: 'a4paper', landscape: false, columns: 1 });
  expect(layout.width).toBeCloseTo(210 / 25.4);
  expect(values(source)).toEqual({ left: 0.5, right: 1, top: 1, bottom: 1, spacing: 1.25 });
  expect(write(source, { left: 1.5 })).toBe(source.replace('36bp', '1.5in'));
  expect(write(source, { spacing: 2 })).toBe(source.replace('1.25', '2'));
  expect(write(source, { right: 1 })).toBe(source);
  expect(write(source, { right: 2 })).toBe(source.replace('2.54cm', '2in'));
  expect(write(source, { top: 2 })).toBe(source.replace('36bp', '36bp,top=2in'));
  expect(write(source, { left: 2, right: 2, top: 2, bottom: 2 }))
    .toBe(source.replace('2.54cm', '2in').replace('25.4mm', '2in').replace('36bp', '2in'));
  expect(write(source, { paper: 'a5paper', columns: 2 }))
    .toBe(source.replace(t`\documentclass`, t`\documentclass[twocolumn]`).replace('a4paper', 'a5paper'));
});

it('keeps class defaults and computed margins when one side is changed', () => {
  const plain = doc('');
  const defaults = readPageLayout(plain);
  // Shipped article.cls uses a 345 TeX point measure on US letter.
  expect((defaults.width - defaults.left - defaults.right) * 72.27).toBeCloseTo(345, 3);
  expect(values(write(plain, { left: 1.5 }))).toEqual({ ...values(plain), left: 1.5 });
  const partial = doc(t`\usepackage[left=1in]{geometry}`);
  // What pdfTeX reports: geometry does not center the text when only one margin is given.
  expect(values(partial)).toEqual({ left: 1, right: 1.275, top: 1.32, bottom: 1.98, spacing: 1 });
  expect(margins(doc(t`\usepackage[top=1in]{geometry}`))).toEqual([1.275, 1.275, 1, 1.32]);
  expect(margins(doc(t`\usepackage[bottom=1in]{geometry}`))).toEqual([1.275, 1.275, 1.32, 1]);
  expect(write(partial, { left: 0.5 })).toBe(partial.replace('1in', '0.5in'));
  expect(values(write(partial, { left: 0.5 }))).toEqual({ ...values(partial), left: 0.5 });
  expect(values(write(partial, { top: 1 }))).toEqual({ ...values(partial), top: 1 });
  expect(values(write(partial, { paper: 'a4paper' }))).toEqual(values(partial));
  const spaceOnly = write(plain, { spacing: 1.5 });
  expect(spaceOnly).toBe(plain.replace(t`\begin{document}`, t`\linespread{1.5}` + '\n' + t`\begin{document}`));
});

// Lengths that pdfTeX reported for these class options: left, right, top, bottom in inches.
const classLengths = [
  ['', 1.8579, 1.8683, 1.7334, 1.6562], ['11pt', 1.7472, 1.7715, 1.8025, 1.7061], ['12pt', 1.5396, 1.564, 1.7472, 1.6632],
  ['a5paper', 1, 1.0078, 1.7749, 1.7052], ['landscape', 3.1032, 3.123, 1.7334, 1.6469], ['twocolumn', 1, 1.0104, 1.7334, 1.6562],
  ['a4paper,twocolumn', 1, 1.0134, 1.7472, 1.6712], ['a4paper,landscape,twocolumn,12pt', 1, 1.007, 1.7887, 1.6983],
];
it.each(classLengths)('gives the margins that TeX uses for the class options "%s"', (options, ...expected) => {
  close(margins(classed(options)), expected);
  // The document's own margins do not affect what the class would use.
  const page = readPageLayout(classed(options, t`\usepackage[margin=1in]{geometry}`));
  expect(page).toMatchObject({ left: 1, right: 1, top: 1, bottom: 1 });
  close(sides.map(side => page.classMargins[side]), expected);
});

// Page size and top left corner of the text that pdfTeX reported, in inches.
it.each([
  ['the class ignores the order of its options', 'letterpaper,a4paper', '', 'letterpaper', 8.5, 11, 1.8579, 1.7334],
  ['geometry replays them in order', 'letterpaper,a4paper', t`\usepackage{geometry}`, 'a4paper', 8.2677, 11.6929, 1.2402, 1.4032],
  ['only geometry knows A3', 'a3paper', '', 'letterpaper', 8.5, 11, 1.8579, 1.7334],
  ['only geometry knows A3', 'a3paper', t`\usepackage{geometry}`, 'a3paper', 11.6929, 16.5354, 1.754, 1.9843],
  ['the class turns the page', 'landscape', t`\usepackage{geometry}`, 'letterpaper', 11, 8.5, 1.65, 1.02],
  ['a later portrait wins', 'landscape', t`\usepackage{geometry}\geometry{portrait}`, 'letterpaper', 8.5, 11, 1.275, 1.32],
  ['a package portrait wins', 'a4paper,landscape', t`\usepackage[portrait]{geometry}`, 'a4paper', 8.2677, 11.6929, 1.2402, 1.4032],
  ['a later paper stays turned', 'landscape', t`\usepackage[letterpaper]{geometry}\geometry{paper=a5paper}`, 'a5paper', 8.2677, 5.8268, 1.2402, 0.6992],
  ['a class without a paper does not turn a custom size', 'landscape', t`\usepackage[paperwidth=5in,paperheight=8in]{geometry}`, 'custom', 5, 8, 0.75, 0.96],
  ['a named paper does', 'letterpaper,landscape', t`\usepackage[paperwidth=5in,paperheight=8in]{geometry}`, 'custom', 8, 5, 1.2, 0.6],
  ['one length can be custom', 'a4paper', t`\usepackage[paperwidth=127mm]{geometry}`, 'custom', 5, 11.6929, 0.75, 1.4032],
  ['a custom height replaces the turned width', 'a4paper', t`\usepackage[paperwidth=5in]{geometry}\geometry{a5paper,landscape}\geometry{paperheight=9in}`, 'custom', 9, 5.8268, 1.35, 0.6992],
  ['header lengths leave the text alone', '', t`\usepackage[left=1in,marginparwidth=1.75cm,headheight=20pt,headsep=5pt,footskip=1cm,showframe]{geometry}`, 'letterpaper', 8.5, 11, 1, 1.32],
])('follows TeX precedence: %s', (_, options, preamble, paper, width, height, left, top) => {
  const page = readPageLayout(classed(options, preamble));
  expect(page).toMatchObject({ paper, landscape: width > height });
  close([page.width, page.height, page.left, page.top], [width, height, left, top]);
});

describe('custom or invalid layouts stay editable in source', () => {
  const cases = [
    t`\usepackage[twoside,margin=2cm]{geometry}`, t`\usepackage[margin=\mylen]{geometry}`,
    t`\usepackage[margin=10in]{geometry}`, t`\usepackage[paperwidth=300in]{geometry}`, t`\usepackage[includehead,margin=1in]{geometry}`,
    t`\usepackage{my-house-style}`, t`\myLayoutCommand`, t`\usepackage{fullpage}`, t`\linespread{Inf}`, t`\setlength{\textwidth}{4in}`,
    t`\setlength\textwidth{4in}`, t`\addtolength{\topmargin}{-1in}`, t`\topmargin -1in`, t`\newcommand\x{\hsize=4in}`,
    t`\ifdraft\usepackage[margin=1in]{geometry}\fi`, t`{\linespread{2}}`,
    t`\AtBeginDocument{\geometry{left=2in}}`, t`\newcommand{\x}{\geometry{top=2in}}`, t`\newcommand\x{\geometry{top=2in}}`,
    t`\newtheorem{x}{\onecolumn}`, t`\newenvironment{x}{\begin{spacing}{2}}{\end{spacing}}`, t`\renewcommand{\normalsize}{\fontsize{14}{20}\selectfont}`,
    t`\renewcommand{\baselinestretch}{1.5}`,
    t`\input{preamble}`, t`\include{preamble}`, t`\subfile{preamble}`, t`\newcommand{\x}{\input{preamble}}`,
    t`\PassOptionsToPackage{margin=1in}{geometry}`,
    t`\usepackage{geometry}\geometry{margin=1in`, t`\geometry{margin=1in}\usepackage{geometry}`,
    t`\onehalfspacing`, t`\setstretch{2}`, t`\usepackage{setspace}\linespread{2}`, t`\usepackage{setspace}\onehalfspacing\linespread{2}`,
    t`\usepackage[unknown]{setspace}`, t`\usepackage{setspace}\setstretch{9}`,
  ];
  it.each(cases)('preserves %s', preamble => {
    const source = doc(preamble);
    expect(readPageLayout(source)).toBeNull();
    expect(write(source, { spacing: 2 })).toBe(source);
  });
  it.each(['twoside', 'landscape,portrait', 'onecolumn,twocolumn', 'twocolumn,twocolumn', 'a0paper', '14pt'])('preserves the class options %s', options => {
    expect(readPageLayout(classed(options))).toBeNull();
  });
  it('ignores quoted boundaries and literal geometry examples, locks on a real body layout switch', () => {
    const p = t`\newcommand{\example}{\begin{document}}`;
    const example = doc(p, body.replace('untouched', t`\verb|\newgeometry{margin=2in}|`));
    expect(write(example, { spacing: 2 })).toBe(example.replace('\n' + body.slice(0, 16), '\n\\linespread{2}\n' + body.slice(0, 16)));
    expect(readPageLayout(doc('', body.replace('untouched', t`\newgeometry{margin=2in}`)))).toBeNull();
    expect(readPageLayout(t`\newcommand{\example}{\begin{document}}`)).toBeNull();
  });
});

it('keeps the layout of a typical article or thesis preamble editable', () => {
  const source = t`\documentclass[11pt, a4paper, english]{report}
\usepackage[utf8]{inputenc}
\usepackage[T1]{fontenc}
\usepackage[a4paper, top=2cm, bottom=2cm, left=3cm, right=3cm, marginparwidth=1.75cm]{geometry}
\usepackage{amsmath, amsthm, bm, physics, mhchem}
\usepackage{microtype,lmodern} % fonts
\usepackage[backend=biber, style=numeric]{biblatex}
\usepackage[colorlinks=true, allcolors=blue]{hyperref}
\usepackage{cleveref,titlesec,fancyhdr,enumitem,caption,subcaption,tikz,pgfplots,siunitx,algorithm,algpseudocode,subfiles}
\addbibresource{refs.bib}
\graphicspath{{images/}{figures/}}
\pagestyle{fancy}
\fancyhf{}
\fancyhead[L]{\leftmark}
\lhead{Thesis}
\renewcommand{\headrulewidth}{0.4pt}
\titleformat{\chapter}{\normalfont\huge\bfseries}{\thechapter}{1em}{}
\titlespacing*{\section}{0pt}{1em}{0.5em}
\captionsetup[figure]{width=0.8\textwidth}
\usetikzlibrary{arrows.meta, positioning}
\pgfplotsset{compat=1.18, width=\textwidth}
\sisetup{per-mode=symbol}
\setlist[itemize]{noitemsep}
\setcounter{tocdepth}{2}
\numberwithin{equation}{section}
\theoremstyle{definition}
\newtheorem{theorem}{Theorem}[section]
\newtheorem*{remark}{Remark}
\crefname{figure}{Fig.}{Figs.}
\DeclarePairedDelimiter\abs{\lvert}{\rvert}
\newcommand\R{\mathbb{R}}
\newcommand{\half}[1]{\includegraphics[width=0.5\textwidth]{#1}}
\setlength\parindent{0pt}
\setlength{\parskip}{6pt}
\makeindex
\title{A thesis}
\begin{document}
\input{chapters/one}
\include{chapters/two}
\subfile{chapters/three}
\ifthenelse{1=1}{yes}{no}
\end{document}`;
  expect(readPageLayout(source)).toMatchObject({ paper: 'a4paper', columns: 1, spacing: 1, font: 10.95 });
  expect(write(source, { left: 1, right: 1 })).toBe(source.replaceAll('3cm', '1in'));
});

describe('changesPageLayout', () => {
  it.each([
    t`\newgeometry{margin=2in}`, t`\restoregeometry`, t`\onecolumn`, t`\twocolumn[Title]`, t`\setlength{\textwidth}{4in}`, t`\setlength \textwidth{4in}`,
    t`\addtolength{\topmargin}{-1cm}`, t`\textheight=9in`, t`\advance\hsize by -1in`, '\n' + t`\oddsidemargin -0.5in`, t`\doublespacing`, t`\linespread{2}\selectfont`,
    t`\begin{spacing}{2}x\end{spacing}`, t`\setlength % why
{\textwidth}{4in}`,
  ])('finds the layout switch in %s', text => {
    expect(changesPageLayout('Text ' + text + ' more')).toBe(true);
    expect(readPageLayout(doc('', body.replace('untouched', text)))).toBeNull();
  });
  it.each([
    t`\input{one} \include{two} \subfile{three}`, t`\includegraphics[width=0.8\textwidth, height=.5\textheight]{a}`, t`\begin{minipage}{\textwidth-2cm}x\end{minipage}`,
    t`\vspace{\baselineskip} \hskip-\baselineskip`, t`\setlength{\parskip}{\baselineskip}`, t`\setlength{\fboxsep}{0.1\textwidth}`, t`\iffalse x\fi \If{x}`,
    t`\verb|\onecolumn|`, t`% \twocolumn`, t`\begin{verbatim}\newgeometry{left=1in}\end{verbatim}`, t`\begin{multicols}{2}x\end{multicols}`,
  ])('allows %s', text => {
    expect(changesPageLayout(text)).toBe(false);
    expect(readPageLayout(doc('', body.replace('untouched', () => text)))).not.toBeNull();
  });
});

it('preserves multicol environments when adjusting their enclosing article page', () => {
  const columns = body.replace('untouched', t`\begin{multicols}{2}First\columnbreak Second\end{multicols}`);
  const source = doc(t`\usepackage{multicol}`, columns);
  const adjusted = write(source, { left: 1.5 }, { spacing: 1.15 });
  expect(values(adjusted)).toEqual({ ...values(source), left: 1.5, spacing: 1.15 });
  expect(adjusted).toContain(t`\usepackage{multicol}`);
  expect(adjusted.endsWith(columns)).toBe(true);
});

it('rejects nonfinite, unknown, mistyped and out-of-bounds edits', () => {
  for (const patch of [{ left: 9 }, { right: -1 }, { top: Infinity }, { bottom: NaN }, { left: '1.5' }, { left: null }, { spacing: 0 }, { spacing: 4 },
    { paper: 3 }, { paper: 'a0paper' }, { paper: undefined }, { landscape: 'yes' }, { landscape: undefined }, { columns: 3 }, { columns: '2' }, { color: 'red' }, {},
    { width: 5 }, { paper: 'custom' }, { paper: 'custom', width: 5 }, { paper: 'custom', width: 0.5, height: 5 }, { paper: 'custom', width: 5, height: Infinity },
    { paper: 'a4paper', width: 5, height: 5 }, { left: 1.5, right: NaN }, { columns: 2, left: 99 }, { paper: 'a5paper', left: 5 }]) {
    expect(write(configured, patch), JSON.stringify(patch)).toBe(configured);
  }
  expect(pageLayoutEdit(configured, null, { left: 2 })).toBeNull();
  const limit = marginLimit(readPageLayout(configured), 'right');
  expect(limit).toBe(6.5);
  expect(values(write(configured, { right: limit })).right).toBe(limit);
});

it('validates margins that change together as a whole', () => {
  const wide = write(configured, { left: 6 });
  expect(write(wide, { right: 5 })).toBe(wide);
  expect(margins(write(wide, { left: 1, right: 5 }))).toEqual([1, 5, 1, 1]);
  expect(write(wide, { left: 4, right: 4 })).toBe(wide);
});

it('updates a shared margin in place when every side it controls gets the same value', () => {
  expect(write(configured, { left: 0.5, right: 0.5, top: 0.5, bottom: 0.5 })).toBe(configured.replace('1in', '0.5in'));
  expect(write(configured, { left: 0.75, right: 0.75 })).toBe(configured.replace('1in', '1in,left=0.75in,right=0.75in'));
  const axes = doc(t`\usepackage{geometry}
\geometry{
  hmargin=1in, % sides
  vmargin=1in  % ends
}`);
  expect(write(axes, { left: 2, right: 2 })).toBe(axes.replace('hmargin=1in', 'hmargin=2in'));
  expect(write(axes, { top: 2 })).toBe(axes.replace('vmargin=1in', 'vmargin=1in,top=2in'));
});

it('loads geometry for an explicit paper or orientation, because the class does not set the PDF page size', () => {
  const plain = doc('% note').replaceAll('\n', '\r\n');
  const before = values(plain);
  const sheet = t`left=1.857894in,right=1.868341in,top=1.733361in,bottom=1.656289in`;
  for (const patch of [{ paper: 'letterpaper' }, { landscape: false }, { paper: 'letterpaper', landscape: false }]) {
    const letter = write(plain, patch);
    expect(letter).toBe(plain.replace(t`\begin{document}`, t`\usepackage{geometry}` + '\r\n' + t`\geometry{${sheet}}` + '\r\n' + t`\begin{document}`));
    expect(values(letter)).toEqual(before);
    expect(pageLayoutEdit(letter, readPageLayout(letter), patch)).toBeNull();
  }
  expect(write(plain, { paper: 'a4paper' })).toContain(t`\geometry{a4paper,left=1.733361in,right=1.76059in,top=1.747198in,bottom=1.671189in}`);
  // All four are written, even one that geometry would compute by itself.
  expect(write(plain, { paper: 'letterpaper', left: 1.275 })).toContain(t`\geometry{` + sheet.replace('1.857894', '1.275') + '}');
  expect(write(plain, { ...before, columns: 1 })).toBe(plain);
  // The class ignores A3, but geometry would pick it up.
  expect(readPageLayout(write(classed('a3paper'), { left: 1 }))).toMatchObject({ paper: 'letterpaper', width: 8.5, left: 1 });
});

it('gives the class margins of every new sheet until the margins are chosen', () => {
  let source = doc('');
  const seen = [];
  for (const patch of [{ paper: 'a5paper' }, { landscape: true }, { paper: 'letterpaper' }, { landscape: false }, { paper: 'custom', width: 7, height: 9 }]) {
    source = write(source, patch);
    const page = readPageLayout(source);
    expect(page).toMatchObject(page.classMargins);
    for (const side of sides) expect(source.match(new RegExp(side + '=', 'g'))).toHaveLength(1);
    seen.push(margins(source));
  }
  close(seen[0], classLengths[3].slice(1));
  close(seen[2], classLengths[4].slice(1));
  close(seen[3], classLengths[0].slice(1));
  expect(margins(write(doc(''), { paper: 'a5paper', landscape: true, columns: 2 }))).toEqual(margins(classed('a5paper,landscape,twocolumn')));
  // One chosen margin is enough to keep the others, too.
  const chosen = margins(write(doc(''), { left: 2 }));
  expect(margins(write(doc(''), { left: 2 }, { paper: 'a4paper' }))).toEqual(chosen);
  expect(margins(write(doc(''), { left: 2 }, { landscape: true }))).toEqual([chosen[3], chosen[2], 2, chosen[1]]);
  close(margins(write(doc(''), { left: 2, paper: 'a4paper' })), [2, 1.8683, 1.7334, 1.6562]);
  // A tiny sheet has no room for them.
  expect(readPageLayout(write(doc(''), { paper: 'custom', width: 2, height: 2 }))).not.toBeNull();
});

it('turns the margins with the page and restores them on the way back', () => {
  const source = classed('a4paper, landscape, 11pt', t`\usepackage[left=1in,right=1.25in,top=1.5in,bottom=2in]{geometry}`);
  const portrait = write(source, { landscape: false });
  expect(portrait).toContain(t`\documentclass[a4paper, 11pt]`);
  expect(readPageLayout(portrait)).toMatchObject({ paper: 'a4paper', landscape: false, left: 1.5, right: 2, top: 1.25, bottom: 1 });
  expect(margins(write(portrait, { landscape: true }))).toEqual([1, 1.25, 1.5, 2]);
  expect(margins(write(configured, { left: 2 }, { landscape: true }))).toEqual([1, 1, 2, 1]);
  expect(margins(write(configured, { left: 2, bottom: 1.5 }, { landscape: true, left: 0.5 }))).toEqual([0.5, 1, 2, 1]);
  expect(write(classed('landscape', t`\usepackage[margin=1in]{geometry}`), { landscape: false })).toBe(configured);
  const undone = classed('landscape', t`\usepackage[margin=1in]{geometry}
\geometry{portrait}`);
  expect(write(undone, { landscape: true })).toBe(undone.replace('portrait', 'landscape'));
});

it('keeps the margins on another paper unless they no longer fit', () => {
  const wide = write(configured, { left: 3, right: 3 });
  expect(margins(write(wide, { paper: 'legalpaper' }))).toEqual([3, 3, 1, 1]);
  expect(margins(write(wide, { paper: 'a5paper' }))).toEqual([1.82, 3, 1, 1]);
  expect(margins(write(wide, { paper: 'a5paper', right: 1 }))).toEqual([3, 1, 1, 1]);
  expect(margins(write(wide, { paper: 'custom', width: 2, height: 5 }))).toEqual([0, 1, 1, 1]);
});

it('writes custom sizes as printed, whatever orientation is already in force', () => {
  const size = source => { const { paper, width, height } = readPageLayout(source); return [paper, width, height]; };
  for (const source of [configured, doc(''), classed('landscape', t`\usepackage{geometry}`), classed('a4paper,landscape', t`\usepackage[margin=1in]{geometry}`),
    doc(t`\usepackage[a4paper,landscape]{geometry}`), doc(t`\usepackage[paperheight=5in]{geometry}`), classed('landscape', t`\usepackage[paperwidth=5in,paperheight=8in]{geometry}`)]) {
    const custom = write(source, { paper: 'custom', width: 9, height: 6 });
    expect(size(custom)).toEqual(['custom', 9, 6]);
    expect(size(write(custom, { landscape: false }))).toEqual(['custom', 6, 9]);
    expect(size(write(custom, { paper: 'custom', width: 6, height: 7 }))).toEqual(['custom', 6, 7]);
    expect(size(write(custom, { paper: 'letterpaper' }))).toEqual(['letterpaper', 11, 8.5]);
    expect(size(write(custom, { paper: 'letterpaper', landscape: false }))).toEqual(['letterpaper', 8.5, 11]);
  }
  expect(write(configured, { paper: 'custom', width: 6, height: 9 }, { paper: 'a4paper' })).toBe(configured.replace('margin', 'a4paper,margin'));
  const square = write(configured, { paper: 'custom', width: 6, height: 6 }, { left: 2 });
  expect(write(square, { landscape: true })).toBe(square);
});

it('edits columns in the class options and restores the source on the way back', () => {
  const cases = [
    [t`\documentclass{article}`, t`\documentclass[twocolumn]{article}`],
    [t`\documentclass[]{report}`, t`\documentclass[twocolumn]{report}`, t`\documentclass{report}`],
    [t`\documentclass[ 11pt, a4paper ]{article}`, t`\documentclass[ 11pt, a4paper,twocolumn ]{article}`],
    [t`\documentclass[onecolumn, 12pt]{article}`, t`\documentclass[twocolumn, 12pt]{article}`, t`\documentclass[12pt]{article}`],
  ];
  for (const [single, double, back = single] of cases) {
    const source = single + '\n' + body;
    expect(readPageLayout(source).columns).toBe(1);
    expect(write(source, { columns: 2 })).toBe(double + '\n' + body);
    expect(readPageLayout(double + '\n' + body).columns).toBe(2);
    expect(write(source, { columns: 2 }, { columns: 1 })).toBe(back + '\n' + body);
  }
  // A blank line is an error inside \documentclass[...], and the comments belong to the author.
  const lines = t`\documentclass[
  11pt, % size
  twocolumn % two
]{article}` + '\n' + body;
  expect(write(lines, { columns: 1 })).toBe(lines.replace('twocolumn', 'onecolumn'));
  expect(write(lines.replace(' % size', ''), { columns: 1 })).toBe(lines.replace(/, % size\n {2}twocolumn/, ''));
  expect(margins(write(configured, { columns: 2 }))).toEqual([1, 1, 1, 1]);
});

describe('setspace', () => {
  it.each([
    ['', t`\singlespacing`, 1], ['', t`\onehalfspacing`, 1.25], ['11pt', t`\onehalfspacing`, 1.213], ['12pt', t`\onehalfspacing`, 1.241],
    ['', t`\doublespacing`, 1.667], ['11pt', t`\doublespacing`, 1.618], ['12pt', t`\doublespacing`, 1.655], ['', t`\setstretch{ 1.3 }`, 1.3],
  ])('reads and replaces, for the class options "%s", %s', (options, command, spacing) => {
    const source = classed(options, t`\usepackage{setspace} % spacing
${command} % keep`);
    expect(readPageLayout(source).spacing).toBe(spacing);
    expect(write(source, { spacing })).toBe(source);
    const edited = write(source, { spacing: 2 });
    expect(edited).toBe(source.replace(command, command.includes('{') ? t`\setstretch{ 2 }` : t`\setstretch{2}`));
    expect(readPageLayout(edited).spacing).toBe(2);
  });
  it('adds one command to a document that only loads the package', () => {
    const source = doc(t`\usepackage{setspace}`);
    expect(write(source, { spacing: 2 }, { spacing: 1.5 })).toBe(source.replace(t`\begin{document}`, t`\setstretch{1.5}` + '\n' + t`\begin{document}`));
    const option = doc(t`\usepackage[doublespacing]{setspace}`);
    expect(readPageLayout(option).spacing).toBe(1.667);
    expect(readPageLayout(write(option, { spacing: 1 })).spacing).toBe(1);
  });
});

// An independent description of what each patch does, in terms of the page alone.
const sheets = Object.fromEntries(papers.map(({ key, width, height }) => [key, [width, height]]));
// size10.clo, step by step, in TeX's integer scaled points.
function standard({ width, height, columns }) {
  const pt = 65536;
  const [w, h, inch] = [width, height, 1].map(n => Math.trunc(n * 72.27 * pt));
  const wholePoints = n => Math.trunc(n / pt) * pt;
  const text = wholePoints(Math.min(w - 2 * inch, 345 * pt * columns));
  const lines = Math.trunc((h - 3.5 * inch) / (12 * pt));
  const textHeight = (lines * 12 + 10) * pt;
  const left = inch + wholePoints((w - text) / 2 - inch);
  const top = inch + wholePoints((h - 2 * inch - (12 + 25 + 30) * pt - textHeight) / 2) + (12 + 25) * pt;
  return [left, w - left - text, top, h - top - textHeight].map(n => n / pt / 72.27);
}
it('checks the independent class margins themselves against TeX', () => {
  for (const [options, ...expected] of classLengths.filter(([options]) => !/1[12]pt/.test(options))) {
    let [width, height] = sheets[options.match(/\w+paper/)?.[0] ?? 'letterpaper'];
    if (options.includes('landscape')) [width, height] = [height, width];
    close(standard({ width, height, columns: options.includes('twocolumn') ? 2 : 1 }), expected);
  }
});
function after(page, patch) {
  const next = { ...page };
  if ('columns' in patch) {
    next.columns = patch.columns;
    if (!page.loaded) next.margins = standard(next);
  }
  if ('spacing' in patch) next.spacing = patch.spacing;
  const resized = 'paper' in patch || 'landscape' in patch;
  if (patch.paper === 'custom') Object.assign(next, { paper: 'custom', width: patch.width, height: patch.height });
  else if (resized) {
    const wasLandscape = page.width > page.height;
    const landscape = patch.landscape ?? wasLandscape;
    const size = patch.paper ? sheets[patch.paper] : [page.width, page.height];
    const [short, long] = [Math.min(...size), Math.max(...size)];
    Object.assign(next, { paper: patch.paper ?? page.paper, width: landscape ? long : short, height: landscape ? short : long });
    const [left, right, top, bottom] = next.margins;
    if (landscape !== wasLandscape) next.margins = landscape ? [bottom, top, left, right] : [top, bottom, right, left];
  }
  const named = sides.map(side => patch[side]);
  const asObject = m => Object.fromEntries(sides.map((side, i) => [side, m[i]]));
  if (resized && named.every(value => value === undefined) && sameMargins(asObject(page.margins), asObject(standard(page)))) next.margins = standard(next);
  const m = next.margins = next.margins.map((value, i) => named[i] ?? value);
  for (const i of [0, 1, 2, 3]) {
    const limit = marginLimit({ ...next, ...asObject(m) }, sides[i]);
    if (named[i] === undefined && resized && m[i] > limit + 0.01) m[i] = Math.max(0, limit);
  }
  if (sides.some((side, i) => side in patch && m[i] > marginLimit({ ...next, ...asObject(m) }, side))) return page;
  next.loaded ||= resized || named.some((value, i) => value !== undefined && Math.abs(value - page.margins[i]) > 1e-5);
  return next;
}
function check(source, expected) {
  const page = readPageLayout(source);
  expect(page).not.toBeNull();
  expect([page.paper, page.landscape, page.columns, page.spacing]).toEqual([expected.paper, expected.width > expected.height, expected.columns, expected.spacing]);
  close([page.width, page.height, ...sides.map(side => page[side])], [expected.width, expected.height, ...expected.margins]);
  // Choosing what is already in force changes nothing, except that a plain class cannot size the PDF page.
  const { paper, landscape, width, height, columns, spacing } = page;
  const current = { ...pick(source, sides), columns, spacing };
  if (expected.loaded) Object.assign(current, paper === 'custom' ? { paper, width, height } : { paper }, { landscape });
  expect(pageLayoutEdit(source, page, current)).toBeNull();
}

it('exhausts all sequences of three legal edits and checks the independent page model at every step', () => {
  const commands = [...[...sides, 'spacing'].flatMap(field => [0.5, 2].map(value => ({ [field]: value }))),
    { columns: 1 }, { columns: 2 }, { landscape: true }, { landscape: false }, { paper: 'letterpaper' }, { paper: 'a5paper' }, { paper: 'custom', width: 9, height: 6 }];
  let checked = 0;
  function walk(source, page, depth) {
    check(source, page);
    expect(source.endsWith(body)).toBe(true);
    checked++;
    if (depth) for (const patch of commands) walk(write(source, patch), after(page, patch), depth - 1);
  }
  walk(configured, { paper: 'letterpaper', width: 8.5, height: 11, margins: [1, 1, 1, 1], spacing: 1, columns: 1, loaded: true }, 3);
  expect(checked).toBe(5220);
});

const margin = fc.integer({ min: 0, max: 48 }).map(n => n / 25);
const inches = fc.integer({ min: 120, max: 400 }).map(n => n / 20);
const page = fc.oneof({ weight: 2, arbitrary: fc.record({ paper: fc.constantFrom(...papers.map(({ key }) => key)), landscape: fc.boolean() }, { requiredKeys: [] }) },
  fc.record({ paper: fc.constant('custom'), width: inches, height: inches }).filter(({ width, height }) => width !== height));
const patches = fc.tuple(page, fc.record({ left: margin, right: margin, top: margin, bottom: margin, columns: fc.constantFrom(1, 2),
  spacing: fc.integer({ min: 10, max: 60 }).map(n => n / 20) }, { requiredKeys: [] })).map(([a, b]) => ({ ...a, ...b }));
// A starting preamble together with the page that it describes.
const starts = fc.record({
  classOptions: fc.constantFrom('', 'a4paper', 'a5paper', 'landscape'), double: fc.boolean(), report: fc.boolean(),
  form: fc.constantFrom('none', 'margin', 'axes', 'sides', 'mixed'), geometryPaper: fc.constantFrom(null, 'a4paper', 'b5paper', 'custom', 'portrait'), call: fc.boolean(),
  spacing: fc.constantFrom(null, 'loaded', 'command', 'stretch', 'linespread'), eol: fc.constantFrom('\n', '\r\n'), m: fc.tuple(margin, margin, margin, margin),
}).map(({ classOptions, double, report, form, geometryPaper, call, spacing, eol, m }) => {
  const options = [classOptions, double && 'twocolumn'].filter(Boolean).join(',');
  const landscape = classOptions === 'landscape';
  const start = { paper: classOptions.endsWith('paper') ? classOptions : 'letterpaper', columns: double ? 2 : 1, spacing: 1, loaded: form !== 'none' };
  [start.width, start.height] = sheets[start.paper];
  if (landscape) [start.width, start.height] = [11, 8.5];
  start.margins = standard(start);
  const lines = [`\\documentclass${options && '[' + options + ']'}{${report ? 'report' : 'article'}}`, '\\usepackage{amsmath} % 100% \\geometry{margin=9in}'];
  if (start.loaded) {
    const text = {
      margin: `margin=${m[0]}in`, axes: `hmargin=${m[0]}in, vmargin=${m[2]}in`, mixed: `margin = ${m[0]}in,top=${m[2]}in`,
      sides: sides.map((side, i) => `${side}=${m[i]}in`).join(', '),
    }[form];
    start.margins = { margin: [m[0], m[0], m[0], m[0]], axes: [m[0], m[0], m[2], m[2]], mixed: [m[0], m[0], m[2], m[0]], sides: m }[form];
    if (geometryPaper === 'custom') Object.assign(start, { paper: 'custom', width: 7, height: 9 });
    else if (geometryPaper === 'portrait') [start.width, start.height] = sheets[start.paper];
    else if (geometryPaper) {
      start.paper = geometryPaper;
      [start.width, start.height] = landscape ? [...sheets[geometryPaper]].reverse() : sheets[geometryPaper];
    }
    const list = [geometryPaper === 'custom' ? 'paperwidth=7in,paperheight=9in' : geometryPaper, text].filter(Boolean).join(',');
    if (call) lines.push('\\usepackage{geometry}', `\\geometry{${list}} % mine`);
    else lines.push(`\\usepackage[${list}]{geometry} % mine`);
  }
  if (spacing === 'linespread') lines.push('\\linespread{1.1}');
  else if (spacing) lines.push('\\usepackage{setspace}', ...{ loaded: [], command: ['\\onehalfspacing % author'], stretch: ['\\setstretch{1.1}'] }[spacing]);
  start.spacing = { command: 1.25, stretch: 1.1, linespread: 1.1 }[spacing] ?? 1;
  return { source: [...lines, body].join(eol), start, eol };
});

it('property-checks random patch sequences on random preambles against the independent model', () => {
  fc.assert(fc.property(starts, fc.array(patches, { minLength: 1, maxLength: 6 }), ({ source, start, eol }, sequence) => {
    let current = source;
    let model = start;
    check(current, model);
    const count = (text, pattern) => text.match(pattern)?.length ?? 0;
    for (const patch of sequence) {
      const model2 = after(model, patch);
      const edited = write(current, patch);
      if (model2 === model) expect(edited).toBe(current);
      check(edited, model2);
      [current, model] = [edited, model2];
      expect(current.endsWith(eol + body)).toBe(true);
      expect(current.includes('% 100% \\geometry{margin=9in}' + eol)).toBe(true);
      for (const comment of ['% mine', '% author']) expect(count(current, comment)).toBe(count(source, comment));
      // However many edits: geometry, its options and one spacing command.
      expect(count(current, /\\geometry\{/g)).toBeLessThanOrEqual(Math.max(2, count(source, /\\geometry\{/g)));
      expect(current.split(eol).length - source.split(eol).length).toBeLessThanOrEqual(3);
      const head = current.slice(0, -body.length);
      expect(count(head, /\r?\n/g)).toBe(head.split(eol).length - 1);
    }
  }), { seed: 1707003, numRuns: 400 });
});

it('property-checks mixed-unit geometry and independent source splices with seeded inputs', () => {
  fc.assert(fc.property(fc.constantFrom(...sides), fc.integer({ min: 1, max: 36 }), fc.constantFrom('in', 'cm', 'mm', 'pt', 'bp'),
    fc.constantFrom('\n', '\r\n'), fc.string({ maxLength: 120 }), (side, n, unit, eol, suffix) => {
      const inches = n / 20;
      const expected = { in: 1, cm: 2.54, mm: 25.4, pt: 72.27, bp: 72 };
      const source = doc(t`\usepackage[margin=1in, ${side} = ${(inches * expected[unit]).toFixed(6)}${unit}]{geometry}`).replaceAll('\n', eol) + suffix;
      expect(values(source)[side]).toBeCloseTo(inches, 5);
      const n2 = inches + 0.25;
      const edited = write(source, { [side]: n2 });
      expect(edited).toBe(source.replace(`${(inches * expected[unit]).toFixed(6)}${unit}`, `${n2}in`));
      expect(values(edited)[side]).toBeCloseTo(n2, 5);
    }), { seed: 1707001, numRuns: 150 });
});

it('fuzzes malformed geometry tokens and keeps the body, comments and untouched input byte-for-byte', () => {
  const chunk = fc.constantFrom('margin=', '2cm', ',top=', '1in', '{', '}', '%', '\r\n', '\\', '紙', ']', ',', 'landscape', 'portrait', 'a5paper', 'paperwidth=', 'paperheight=', '9in');
  fc.assert(fc.property(fc.array(chunk, { maxLength: 24 }), fc.boolean(), (chunks, landscape) => {
    const source = doc('\\usepackage[' + chunks.join('') + ']{geometry} % neighbour');
    const changed = write(source, { left: 1.75, landscape });
    if (!readPageLayout(source)) expect(changed).toBe(source);
    else {
      expect(changed.endsWith(body)).toBe(true);
      expect(changed).toContain('% neighbour');
      expect(readPageLayout(changed)).toMatchObject({ left: 1.75, landscape });
    }
  }), { seed: 1707002, numRuns: 600 });
});
