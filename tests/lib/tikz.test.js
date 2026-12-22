import { expect, it } from 'vitest';
import fc from 'fast-check';
import { addTikz, changeTikz, parseTikz, tikzElementLimit } from '../../src/lib/tikz';
import { tikzSvg, tikzViewBox } from '../../src/lib/tikzDrawing';
import { htmlToLatex, latexToHtml } from '../../src/lib/latex';
import { accessibleHtml } from '../../src/lib/accessibleHtml';
import { normalizeLatexForPdf } from '../../src/features/compiler/pdfDocument';
import { sanitizeEditorHtml } from '../../src/lib/sanitize';

const wrap = body => '\\begin{tikzpicture}\r\n' + body + '\r\n\\end{tikzpicture}';
const t = String.raw;
const nodes = t`\node[draw,circle] (a) at (-1,0) {Start};
% a comment with \end{tikzpicture} and ;;
\node[draw] (b) at (3,.5) {End};
\draw[->] (a) edge (b);`;
const render = src => {
  const div = document.createElement('div');
  div.innerHTML = sanitizeEditorHtml(latexToHtml(src));
  return div;
};

it('keeps comments, line endings and untouched numbers byte-for-byte, and moves attached edges', () => {
  const raw = wrap(nodes);
  const m = parseTikz(raw);
  expect(m.elements.map(el => el.kind)).toEqual(['node', 'node', 'line']);
  expect(changeTikz(m, 2, 'move', 1, 0)).toBe(raw.replace('(-1,0)', '(0,0)').replace('(3,.5)', '(4,.5)'));
  expect(changeTikz(m, 1, 'resize', 1, 0)).toMatch(/\[draw,minimum size=[.\d]+cm\] \(b\)/);
  const removed = changeTikz(m, 0, 'delete');
  expect(removed).toBe(raw.replace(m.source.slice(m.elements[0].start, m.elements[0].end), '').replace('\\draw[->] (a) edge (b);', ''));
  expect(parseTikz(removed).elements).toHaveLength(1);
  expect(htmlToLatex(render(raw))).toBe(raw);
  expect(parseTikz(addTikz(m, 'edge', 'a', 'b')).elements).toHaveLength(4);
  expect(addTikz(m, 'edge', 'a', 'a')).toBe(raw);
});

it('bounds parsing and sends unsupported or configured syntax intact to source and native TeX', async () => {
  for (const body of [t`\draw (missing) -- (1,2);`, t`\draw (1,2) .. controls (3,4) .. (5,6);`,
    t`\node at (0,1) {\textbf{Markup}};`, t`\node at (0,0) {<tag>};`, t`\draw[draw=red=other] (0,0) -- (1,0);`,
    t`\fill (1000,0) circle (1);`, t`\draw (1,1) circle (-0.2);`, ' '.repeat(32768),
    (t`\draw (0,0)--(1,1);`).repeat(tikzElementLimit + 1)]) expect(parseTikz(wrap(body))).toBeNull();
  const unsupported = wrap(t`\draw (0,0) parabola (2,1);`);
  const raw = wrap(nodes);
  const doc = t`\documentclass{article}
\tikzset{every node/.style={rotate=15}}
\begin{document}
${raw}
\end{document}`;
  expect(render(doc).querySelector('img')).toBeNull();
  expect(htmlToLatex(render(doc))).toBe(raw);
  expect(render(raw).querySelector('img').src).toContain('data:image/svg+xml;charset=utf-8,');
  expect(render(unsupported).querySelector('input').value).toBe('Edit TikZ code');
  expect(normalizeLatexForPdf(doc)).toBe(doc.replace('\\begin{document}', '\\usepackage{tikz}\n\\begin{document}'));
  expect(normalizeLatexForPdf(t`\documentclass{article}\begin{document}\verb|\begin{tikzpicture}|\end{document}`)).not.toContain('usepackage');
  const reader = new DOMParser().parseFromString(await accessibleHtml(raw + '\n\n' + unsupported, 'Diagrams'), 'text/html');
  expect(reader.querySelector('img').alt).toContain('Edge from a to b');
  expect(reader.querySelector('code').textContent.replace(/\r\n/g, '\n')).toBe(unsupported.replace(/\r\n/g, '\n'));
  expect(reader.querySelector('input')).toBeNull();
});

it('keeps full precision on an untouched axis and respects parser limits after visual edits', () => {
  const raw = wrap(t`\draw (-.12345678,1) circle (.333333cm);`);
  const model = parseTikz(raw);
  expect(changeTikz(model, 0, 'move', 0, 1)).toBe(raw.replace(',1)', ',2)'));
  expect(changeTikz(model, 0, 'move', 0, 0)).toBe(raw);
  expect(changeTikz(model, 0, 'resize', 0, .1)).toBe(raw.replace('.333333cm', '0.433cm'));
  const full = wrap(' '.repeat(32768 - wrap('').length));
  expect(parseTikz(full)).toBeTruthy();
  expect(addTikz(parseTikz(full), 'node')).toBe(full);
  const added = addTikz(model, 'axes');
  expect(parseTikz(added).elements.slice(1).map(el => el.caption.text)).toEqual(['x', 'y']);
  const math = parseTikz(wrap(t`\node[blue,draw] (a) at (0,0) {$A$};`));
  expect(tikzSvg(math)).toContain('font-style="italic"');
  expect(changeTikz(math, 0, 'label', 'Edited')).toBe(math.source.replace('$A$', 'Edited'));
  expect(changeTikz(math, 0, 'label', '<text>')).toBe(math.source);
});

it('renders native literal coordinates, clipped named edges, shapes and labeled axis lines', () => {
  const model = parseTikz(wrap(nodes + '\n' + t`\draw (2,1) rectangle (-2,-1);
\fill[fill=blue] (0,0) circle (.5cm);
\draw (0,1) ellipse (2cm and 1cm);
\draw[->] (0,0) -- (3,0) node[right] {$x$};`));
  const drawing = new DOMParser().parseFromString(tikzSvg(model), 'image/svg+xml');
  expect(drawing.querySelector('parsererror')).toBeNull();
  expect(drawing.querySelectorAll('polygon')).toHaveLength(2);
  expect(drawing.querySelector('ellipse[rx="2"]').getAttribute('cy')).toBe('-1');
  expect(drawing.querySelector('rect[x="-2"]').getAttribute('height')).toBe('2');
  expect(Number(drawing.querySelector('line').getAttribute('x1'))).toBeGreaterThan(-1);
  expect(Number(drawing.querySelector('line').getAttribute('x2'))).toBeLessThan(3);
  expect(drawing.querySelectorAll('text')[2].textContent).toBe('x');
  expect(tikzViewBox(model).every(Number.isFinite)).toBe(true);
});

it('seeded coordinate edits match an independent source oracle and preserve untouched comments', () => {
  const n = fc.integer({ min: -30, max: 30 });
  fc.assert(fc.property(n, n, n, n, n, n, fc.boolean(), (x, y, bx, by, dx, dy, resize) => {
    const picture = (a, b, c, d) => wrap(`% (0, 0) untouched\r\n  \\draw[thick] ( ${a},${b} ) rectangle (${c} , ${d}); % next\r\n\\node (first) at (.25,0) {Hi};`);
    const original = picture(x, y, bx, by);
    const changed = changeTikz(parseTikz(original), 0, resize ? 'resize' : 'move', dx, dy);
    expect(changed).toBe(picture(resize ? x : x + dx, resize ? y : y + dy, bx + dx, by + dy));
    expect(parseTikz(changed).elements).toHaveLength(2);
  }), { seed: 9215, numRuns: 220 });
  fc.assert(fc.property(fc.string({ maxLength: 500 }), input => {
    const model = parseTikz(wrap(input));
    if (model) expect(tikzViewBox(model).every(Number.isFinite)).toBe(true);
  }), { seed: 9216, numRuns: 200 });
});

it('exhausts node moves and deletions over every simple graph of three named nodes', () => {
  const names = ['a', 'b', 'c'];
  const pairs = [[0, 1], [0, 2], [1, 2]];
  for (let mask = 0; mask < 8; mask++) {
    const edges = pairs.filter((_, bit) => mask & (1 << bit));
    const graph = [
      ...names.map((name, i) => '\\node (' + name + ') at (' + i + ',0) {' + name + '};'),
      ...edges.map(([a, b]) => '\\draw (' + names[a] + ') edge (' + names[b] + ');'),
    ];
    const start = parseTikz(wrap(graph.join('\r\n')));
    for (const [index, name] of names.entries()) {
      for (const dx of [-1, 0, 1]) {
        const moved = parseTikz(changeTikz(start, index, 'move', dx, 0));
        expect([...moved.nodes.values()].map(n => n.a.x.value)).toEqual(names.map((_, i) => i + (i === index ? dx : 0)));
        const next = parseTikz(changeTikz(moved, index, 'delete'));
        expect([...next.nodes.keys()]).toEqual(names.filter(other => other !== name));
        const expected = edges.filter(pair => !pair.includes(index)).map(pair => pair.map(i => names[i]));
        expect(next.elements.filter(el => el.kind === 'line').map(el => [el.a.node.name, el.b.node.name])).toEqual(expected);
      }
    }
  }
});
