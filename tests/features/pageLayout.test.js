import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { marginLimit, readPageLayout, sides, pageLayoutEdit } from '../../src/features/layout/pageLayout';

const t = String.raw;
const body = t`\begin{document}
  untouched \textbf{body} % keep
\end{document}
tail`;
const doc = (preamble = '', content = body) => t`\documentclass{article}` + '\n' + preamble + '\n' + content;
function write(source, side, value) {
  const edit = pageLayoutEdit(source, readPageLayout(source), side, value);
  return edit ? source.slice(0, edit.start) + edit.text + source.slice(edit.end) : source;
}
const values = source => {
  const layout = readPageLayout(source);
  return Object.fromEntries([...sides, 'spacing'].map(field => [field, layout[field]]));
};
const configured = doc(t`\usepackage[margin=1in]{geometry}`);

it('reads standard class and geometry lengths and edits exactly one source range', () => {
  const source = doc(t`% \geometry{margin=9in}
\newcommand{\foo}{hello}
\usepackage[a4paper,hmargin=2.54cm, vmargin=25.4mm]{geometry}
\geometry{ left =  36bp  } % keep
\linespread{ 1.25 }`).replaceAll('\n', '\r\n');
  const layout = readPageLayout(source);
  expect(layout.width).toBeCloseTo(210 / 25.4);
  expect(values(source)).toEqual({ left: 0.5, right: 1, top: 1, bottom: 1, spacing: 1.25 });
  expect(write(source, 'left', 1.5)).toBe(source.replace('36bp', '1.5in'));
  expect(write(source, 'spacing', 2)).toBe(source.replace('1.25', '2'));
  expect(write(source, 'right', 1)).toBe(source);
  const generated = write(source, 'right', 2);
  expect(generated.replace(/\\geometry\{left=0\.5in,right=2in,top=1in,bottom=1in\}\r\n/, '')).toBe(source);
});

it('keeps class defaults and independently computed opposite margins when one side is changed', () => {
  const plain = doc('');
  const defaults = readPageLayout(plain);
  // Shipped article.cls uses a 345 TeX point measure on US letter.
  expect((defaults.width - defaults.left - defaults.right) * 72.27).toBeCloseTo(345, 3);
  expect(values(write(plain, 'left', 1.5))).toEqual({ ...values(plain), left: 1.5 });
  const partial = doc(t`\usepackage[left=1in]{geometry}`);
  expect(values(partial)).toEqual({ left: 1, right: 1.55, top: 1.32, bottom: 1.98, spacing: 1 });
  expect(values(write(partial, 'left', 0.5))).toEqual({ ...values(partial), left: 0.5 });
  const spaceOnly = write(plain, 'spacing', 1.5);
  expect(spaceOnly).toBe(plain.replace(t`\begin{document}`, t`\linespread{1.5}` + '\n' + t`\begin{document}`));
});

describe('custom or invalid layouts stay editable in source', () => {
  const cases = [
    t`\usepackage[twoside,margin=2cm]{geometry}`, t`\usepackage[margin=\mylen]{geometry}`,
    t`\usepackage[margin=10in]{geometry}`, t`\usepackage[paperwidth=8in]{geometry}`,
    t`\usepackage{my-house-style}`, t`\myLayoutCommand`, t`\usepackage{fullpage}`, t`\usepackage{setspace}`, t`\linespread{Inf}`, t`\setlength{\textwidth}{4in}`,
    t`\ifdraft\usepackage[margin=1in]{geometry}\fi`, t`{\linespread{2}}`,
    t`\AtBeginDocument{\geometry{left=2in}}`, t`\newcommand{\x}{\geometry{top=2in}}`,
    t`\input{preamble}`, t`\PassOptionsToPackage{margin=1in}{geometry}`,
    t`\usepackage{geometry}\geometry{margin=1in`,
  ];
  it.each(cases)('preserves %s', preamble => {
    const source = doc(preamble);
    expect(readPageLayout(source)).toBeNull();
    expect(write(source, 'spacing', 2)).toBe(source);
  });
  it('ignores quoted boundaries and literal geometry examples, locks on a real body layout switch', () => {
    const p = t`\newcommand{\example}{\begin{document}}`;
    const example = doc(p, body.replace('untouched', t`\verb|\newgeometry{margin=2in}|`));
    expect(write(example, 'spacing', 2)).toBe(example.replace('\n' + body.slice(0, 16), '\n\\linespread{2}\n' + body.slice(0, 16)));
    expect(readPageLayout(doc('', body.replace('untouched', t`\newgeometry{margin=2in}`)))).toBeNull();
    expect(readPageLayout(t`\newcommand{\example}{\begin{document}}`)).toBeNull();
  });
});

it('preserves multicol environments when adjusting their enclosing article page', () => {
  const columns = body.replace('untouched', t`\begin{multicols}{2}First\columnbreak Second\end{multicols}`);
  const source = doc(t`\usepackage{multicol}`, columns);
  const adjusted = write(write(source, 'left', 1.5), 'spacing', 1.15);
  expect(values(adjusted)).toEqual({ ...values(source), left: 1.5, spacing: 1.15 });
  expect(adjusted).toContain(t`\usepackage{multicol}`);
  expect(adjusted.endsWith(columns)).toBe(true);
});

it('rejects nonfinite, unknown and out-of-bounds edits', () => {
  for (const [key, n] of [['left', 9], ['right', -1], ['top', Infinity], ['bottom', NaN], ['spacing', 0], ['spacing', 4], ['paper', 3]]) {
    expect(write(configured, key, n)).toBe(configured);
  }
  const limit = marginLimit(readPageLayout(configured), 'right');
  expect(values(write(configured, 'right', limit)).right).toBe(limit);
});

it('exhausts all sequences of three legal edits and checks the independent five-field model at every step', () => {
  const commands = [...sides, 'spacing'].flatMap(side => [0.5, 2].map(value => [side, value]));
  let checked = 0;
  function walk(source, model, depth) {
    expect(values(source)).toEqual(model);
    expect(source.endsWith(body)).toBe(true);
    checked++;
    if (depth) for (const [side, value] of commands) walk(write(source, side, value), { ...model, [side]: value }, depth - 1);
  }
  walk(configured, { left: 1, right: 1, top: 1, bottom: 1, spacing: 1 }, 3);
  expect(checked).toBe(1111);
});

it('property-checks mixed-unit geometry and independent source splices with seeded inputs', () => {
  fc.assert(fc.property(fc.constantFrom(...sides), fc.integer({ min: 1, max: 36 }), fc.constantFrom('in', 'cm', 'mm', 'pt', 'bp'),
    fc.constantFrom('\n', '\r\n'), fc.string({ maxLength: 120 }), (side, n, unit, eol, suffix) => {
      const inches = n / 20;
      const expected = { in: 1, cm: 2.54, mm: 25.4, pt: 72.27, bp: 72 };
      const source = doc(t`\usepackage[margin=1in, ${side} = ${(inches * expected[unit]).toFixed(6)}${unit}]{geometry}`).replaceAll('\n', eol) + suffix;
      expect(values(source)[side]).toBeCloseTo(inches, 5);
      const n2 = inches + 0.25;
      const edited = write(source, side, n2);
      expect(edited).toBe(source.replace(`${(inches * expected[unit]).toFixed(6)}${unit}`, `${n2}in`));
      expect(values(edited)[side]).toBeCloseTo(n2, 5);
    }), { seed: 1707001, numRuns: 150 });
});

it('fuzzes malformed geometry tokens and keeps the body, comments and untouched input byte-for-byte', () => {
  fc.assert(fc.property(fc.array(fc.constantFrom('margin=', '2cm', ',top=', '1in', '{', '}', '%', '\r\n', '\\', '紙', ']'), { maxLength: 24 }), chunks => {
    const source = doc('\\usepackage[' + chunks.join('') + ']{geometry} % neighbour');
    const model = readPageLayout(source);
    const changed = write(source, 'left', 1.75);
    if (!model) expect(changed).toBe(source);
    else {
      expect(changed.endsWith(body)).toBe(true);
      expect(changed).toContain('% neighbour');
      expect(values(changed).left).toBe(1.75);
    }
  }), { seed: 1707002, numRuns: 300 });
});
