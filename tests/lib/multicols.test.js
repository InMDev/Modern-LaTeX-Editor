import { expect, it } from 'vitest';
import fc from 'fast-check';
import { customLatexRanges } from '../../src/lib/customLatex';
import { htmlToLatex, latexToHtml, splitLatexDocument } from '../../src/lib/latex';
import { sanitizeEditorHtml } from '../../src/lib/sanitize';
import { normalizeLatexForPdf } from '../../src/features/compiler/pdfDocument';
import { inferRequiredPackages } from '../../src/lib/preamble';

const start = count => '\\begin{multicols}{' + count + '}';
const end = '\\end{multicols}';
const wrap = (count, content) => start(count) + '\n' + content + '\n' + end;
const render = source => {
  const root = document.createElement('div');
  root.innerHTML = sanitizeEditorHtml(latexToHtml(source));
  return root;
};
const fields = root => Array.from(root.querySelectorAll('.texure-custom-latex textarea'), el => el.value);
const ranges = source => [...customLatexRanges(source)].map(([a, b, , kind]) => [source.slice(a, b), kind]);

it('model-checks all ordered column layouts up to three grammar productions deep', () => {
  // Independently compose source and expected token events. Nest, concatenate,
  // insert an opaque command or literal environment, or wrap in unsupported options.
  const seed = { source: '\\columnbreak', events: [['\\columnbreak', 'column-break']] };
  let layer = [seed], checked = 0;
  for (let depth = 0; depth <= 3; depth++) {
    const next = [];
    for (const { source, events } of layer) {
      const outer = wrap(2, source);
      expect(ranges(outer)).toEqual([[start(2), 'columns-open'], ...events, [end, 'columns-close']]);
      checked++;
      next.push({ source: wrap(3, source), events: [[start(3), 'columns-open'], ...events, [end, 'columns-close']] });
      next.push({ source: source + '\n' + source, events: [...events, ...events] });
      const raw = '\\sample{' + end + '}';
      next.push({ source: source + '\n' + raw, events: [...events, [raw, undefined]] });
      next.push({ source: '\\begin{verbatim}\n' + end + '\n\\end{verbatim}\n' + source, events });
      const optional = start(4) + '[Heading]\n' + source + '\n' + end;
      next.push({ source: optional, events: [[optional, undefined]] });
    }
    layer = next;
  }
  expect(checked).toBe(156);
});

it('keeps every valid count and editable block scope across two source/DOM round trips', () => {
  const para = '\\textbf{Col} $x$';
  const note = '\\footnote{A}';
  const float = '\\begin{figure*}\r\n\\caption{A}\r\n\\end{figure*}';
  const table = '\\begin{tabular}{l}\n{cell} \\\\\n\\end{tabular}';
  const source = n => 'Before\n\n' + wrap(n, [para, '\\section{Inside}', '\\begin{itemize}\\item One\\end{itemize}', table, '\\[x^2\\]', note, float].join('\n\n')) + '\n\nAfter';
  for (let n = 2; n <= 20; n++) {
    const first = render(source(n));
    const saved = htmlToLatex(first);
    expect(saved).toContain(float);
    for (const root of [first, render(saved)]) {
      expect([...root.children].map(el => el.tagName)).toEqual(['P', 'DIV', 'P']);
      const section = root.children[1];
      expect(section.style.columnCount).toBe(String(n));
      expect(section.querySelector('b').textContent).toBe('Col');
      expect(section.querySelector('h1').textContent).toBe('Inside');
      expect(section.querySelector('li').textContent).toBe('One');
      expect(section.querySelector('td textarea').value).toBe('cell');
      expect(section.querySelector('.math-block')).toBeTruthy();
      expect(section.querySelector('.math-inline')).toBeTruthy();
      expect(section.querySelector('.texure-footnote')).toBeTruthy();
      expect(fields(root)).toEqual([float.replaceAll('\r\n', '\n')]);
    }
    expect(htmlToLatex(render(saved))).toBe(saved);
  }
});

it('preserves unsupported options, malformed boundaries, comments and manually authored packages', () => {
  for (const raw of [
    ...['1', '0', '21', '-2', '2.5', '02', '\\thecount', '2; width:100%'].map(count => wrap(count, 'Body')),
    start(3) + '[Full width][2in]Body' + end,
    start(3) + '% heading\r\n[Full width]Body' + end,
    start(3) + '\nUnfinished % ' + end,
    start(2) + 'Body\\end {multicols}',
    '\\begin{multicols*}{3}Body\\end{multicols*}', end,
  ]) {
    const root = render(raw);
    expect(root.querySelector('.texure-columns')).toBeNull();
    expect(htmlToLatex(root)).toBe(raw);
  }
  const unfinished = start(2) + 'Still typing';
  const parts = splitLatexDocument('\\begin{document}Before\n\n' + unfinished + '\n\\end{document}');
  expect(parts.end).toBe('\\end{document}');
  expect(fields(render(parts.body))).toEqual([unfinished + '\n']);
  const comment = '% ' + end + '\r\n';
  const raw = wrap(2, 'A' + comment + 'B\n\\columnbreak[1]\nC');
  expect(htmlToLatex(render(raw))).toContain(comment);
  expect(htmlToLatex(render(raw))).toContain('\\columnbreak[1]');
  const pre = '\\documentclass{article}\n\\usepackage[balancingshow]{multicol}\n\\begin{document}';
  const source = pre + '\n' + raw + '\n\\end{document}';
  expect(normalizeLatexForPdf(source)).toBe(source);
  const manual = source.replace('\\usepackage[balancingshow]{multicol}', '\\RequirePackage [balancingshow] {multicol}');
  expect(normalizeLatexForPdf(manual)).toBe(manual);
  const noPackage = source.replace('\\usepackage[balancingshow]{multicol}\n', '');
  expect(normalizeLatexForPdf(noPackage)).toContain('\\usepackage{multicol}\n\\begin{document}');
  expect(inferRequiredPackages(raw)).toContain('multicol');
  for (const literal of ['% ' + raw.replaceAll('\n',' '), '\\verb|' + start(2) + '|', '\\sample{' + raw + '}', '\\begin{verbatim}\n' + raw + '\n\\end{verbatim}']) {
    expect(inferRequiredPackages(literal)).not.toContain('multicol');
  }
});

it('property-checks generated adjacent scopes, empty bodies, explicit breaks and untouched neighbors', () => {
  const paragraph = fc.constantFrom('Word', '\\textit{Inside}', '$x$', '\\cmd{opaque}', '\\columnbreak');
  const layout = fc.array(fc.tuple(fc.integer({ min: 2, max: 20 }), fc.array(paragraph, { maxLength: 5 })), { minLength: 1, maxLength: 4 });
  fc.assert(fc.property(layout, groups => {
    const body = ['Before', ...groups.map(([n, p]) => wrap(n, p.join('\n\n'))), 'After'].join('\n\n');
    const root = render(body);
    root.lastElementChild.textContent += ' edit';
    const rebuilt = render(htmlToLatex(root));
    expect([...rebuilt.querySelectorAll('.texure-columns')].map(el => Number(el.style.columnCount))).toEqual(groups.map(([n]) => n));
    expect([...rebuilt.querySelectorAll(':scope > p')].map(p => p.textContent)).toEqual(['Before', 'After edit']);
    expect(rebuilt.querySelectorAll('.texure-column-break').length).toBe(groups.flatMap(([, p]) => p).filter(p => p === '\\columnbreak').length);
  }), { seed: 531, numRuns: 70 });
});

it('fuzzes truncated and interleaved syntax for balanced renderable scopes and disjoint preserved ranges', () => {
  const atom = fc.constantFrom(start(2), start('bad'), end, '\\end {multicols}', '\\columnbreak', '\\verb|' + end + '|', '%', '$', '\n', '{', '}', '[h]', '\\user{');
  fc.assert(fc.property(fc.array(atom, { maxLength: 45 }), parts => {
    const source = parts.join('');
    let stop = 0, depth = 0;
    for (const [a, b, , kind] of customLatexRanges(source)) {
      expect(a).toBeGreaterThanOrEqual(stop);
      expect(b).toBeGreaterThan(a);
      expect(b).toBeLessThanOrEqual(source.length);
      if (kind === 'columns-open') depth++;
      if (kind === 'columns-close') depth--;
      expect(depth).toBeGreaterThanOrEqual(0);
      stop = b;
    }
    expect(depth).toBe(0);
  }), { seed: 529, numRuns: 800 });
});
