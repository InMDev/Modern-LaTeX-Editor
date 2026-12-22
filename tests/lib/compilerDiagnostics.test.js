import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { compilerDiagnostics } from '../../src/features/compiler/diagnostics';

const issue = line => '! Undefined control sequence.\nl.' + line + ' \\wrong';
const offset = (lines, index, eol) => lines.slice(0, index).reduce((sum, value) => sum + value.length + eol.length, 0);

describe('compiler diagnostic source locations', () => {
  it('exhausts all short source line and terminator combinations at every valid and invalid location', () => {
    const alphabet = ['', 'α', '\\textbf{x}'];
    let layer = [[]];
    for (let length = 1; length <= 4; length++) {
      layer = layer.flatMap(lines => alphabet.map(line => [...lines, line]));
      for (const lines of layer) for (const eol of ['\n', '\r', '\r\n']) {
        const source = lines.join(eol);
        for (let line = 0; line <= lines.length + 1; line++) {
          const [item] = compilerDiagnostics(issue(line), source);
          if (line === 0 || line > lines.length) expect(item.range).toBeNull();
          else {
            const start = offset(lines, line - 1, eol);
            expect(item.range).toEqual({ line, start, end: start + lines[line - 1].length });
          }
        }
      }
    }
  });

  it('maps real TeX errors, warnings, file/line/column locations, and wrapped citations', () => {
    const source = 'First\r\nbad math\r\nagain';
    const log = [
      '(./main.tex', '(./package.sty', '! Bad package option.', 'l.2 option', ')',
      '! Missing $ inserted.', '<inserted text>', '                $', 'l.2 bad math',
      'Overfull \\hbox (2pt too wide) in paragraph at lines 1--2',
      './main.tex:3:2: Undefined control sequence.',
      './other.tex:1: Error in included file.',
      "LaTeX Warning: Citation 'paper' undefined", '               on input line 2.',
      './main.tex:3:2: Undefined control sequence.', ')',
    ].join('\n');
    const entries = compilerDiagnostics(log, source);
    expect(entries.map(x => [x.severity, x.range?.line])).toEqual([
      ['Error', undefined], ['Error', 2], ['Warning', 1], ['Error', 3], ['Error', undefined], ['Warning', 2],
    ]);
    expect(source.slice(entries[3].range.start, entries[3].range.end)).toBe('g');
    expect(entries[1].hint).toMatch(/math delimiters/);
    expect(entries[2].hint).toMatch(/break/);
    expect(entries[5].hint).toMatch(/key/);
    expect(compilerDiagnostics('No pages of output.', source)).toEqual([]);
  });

  it('maps neighboring user lines around generated packages and leaves generated-only errors unlinked', () => {
    const source = 'head\r\nsame\r\nsame\r\n\\bad\r\nend';
    const compiled = 'head\n\\usepackage{listings}\nsame\nsame\n\\bad\nend';
    const entries = compilerDiagnostics(issue(2) + '\n' + issue(5), source, compiled);
    expect(entries[0].range).toBeNull();
    expect(entries[1].range.line).toBe(4);
    expect(source.slice(entries[1].range.start, entries[1].range.end)).toBe('\\bad');
  });

  it('preserves source slices for seeded generated Unicode lines after preamble insertion', () => {
    fc.assert(fc.property(fc.array(fc.string({ unit: fc.constantFrom('a', '🪷', '\\', '{', '}', ' ') }), { minLength: 1, maxLength: 25 }),
      fc.constantFrom('\n', '\r', '\r\n'), (parts, eol) => {
        const lines = parts.map((part, i) => i + ' ' + part);
        const source = lines.join(eol);
        const compiled = ['generated preamble', ...lines].join('\n');
        const entries = compilerDiagnostics(lines.map((_, i) => issue(i + 2)).join('\n'), source, compiled);
        expect(entries.map(x => source.slice(x.range.start, x.range.end))).toEqual(lines);
      }), { seed: 14701, numRuns: 160 });
  });

  it('fuzzes truncated logs and extreme positions without pointing outside the document', () => {
    const atom = fc.constantFrom(')', '(', '((./main.tex', '! Missing }', 'l.', '9'.repeat(30), ':42:', 'x', '\r\n', '\n', ' ');
    fc.assert(fc.property(fc.array(atom, { maxLength: 65 }), fc.string(), (parts, source) => {
      for (const { range } of compilerDiagnostics(parts.join(''), source)) {
        if (range) expect(range.start >= 0 && range.start <= range.end && range.end <= source.length).toBe(true);
      }
    }), { seed: 14702, numRuns: 450 });
  });
});
