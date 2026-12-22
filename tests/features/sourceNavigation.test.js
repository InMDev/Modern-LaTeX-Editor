// @vitest-environment node
import { describe, expect, it } from 'vitest';
import fc from 'fast-check';
import { documentOutline } from '../../src/lib/customLatex';
import { currentHeading, relatedLinks, visibleHeadings } from '../../src/features/source/outlineNavigation';
import { sourceOffsets } from '../../src/features/source/sourceOffsets';
import { findSourceMatches, sourceReplacement } from '../../src/features/source/sourceSearch';

function* words(alphabet, max, prefix = '') {
  yield prefix;
  if (prefix.length < max) for (const char of alphabet) yield* words(alphabet, max, prefix + char);
}

describe('source navigation models', () => {
  it('exhausts short documents, queries and replacement positions against literal split/join', () => {
    for (const text of words('ab', 5)) {
      for (const query of words('ab', 3)) {
        const spans = findSourceMatches(text, query, false);
        if (!query) { expect(spans).toEqual([]); continue; }
        const parts = text.split(query);
        expect(spans).toHaveLength(parts.length - 1);
        let start = 0;
        for (const [i, span] of spans.entries()) {
          start += parts[i].length;
          expect(span).toEqual({ start, end: start + query.length });
          expect(sourceReplacement(text, query, false, '$1', span)).toBe(parts.slice(0, i + 1).join(query) + '$1' + parts.slice(i + 1).join(query));
          start = span.end;
        }
        expect(sourceReplacement(text, query, false, '$1')).toBe(parts.join('$1'));
      }
    }
  });

  it('exhausts CR, LF and CRLF mappings in both directions including insertion points', () => {
    for (const text of words('x\r\n', 5)) {
      const offsets = sourceOffsets(text);
      let display = 0;
      expect(offsets.toSource(0)).toBe(0);
      for (let raw = 1; raw <= text.length; raw++) {
        if (text.slice(raw - 2, raw) !== '\r\n') display++;
        expect(offsets.toDisplay(raw)).toBe(display);
        if (text.slice(raw - 1, raw + 1) !== '\r\n') expect(offsets.toSource(display)).toBe(raw);
      }
    }
  });

  it('exhausts shallow outline hierarchies and every collapse mask against an ancestor stack', () => {
    for (const levels of words('012', 4)) {
      const headings = Array.from(levels, (level, start) => ({ start, level: +level }));
      for (let mask = 0; mask < 2 ** levels.length; mask++) {
        const collapsed = new Set(headings.filter(h => mask & (1 << h.start)).map(h => h.start));
        const parents = [];
        const visible = headings.filter(h => {
          while (parents.length && parents.at(-1).level >= h.level) parents.pop();
          const hidden = parents.some(p => collapsed.has(p.start));
          parents.push(h);
          return !hidden;
        });
        expect(visibleHeadings(headings, collapsed).map(h => h.start)).toEqual(visible.map(h => h.start));
      }
    }
  });

  it('handles regex captures, context, empty matches, repeated text, unicode and errors', () => {
    const text = '🪴 a12 a12\nz';
    const expression = '(?<=a)(?<num>\\d+)';
    const second = findSourceMatches(text, expression, true)[1];
    expect(sourceReplacement(text, expression, true, '<$<num>,$1,$&,$$>', second)).toBe('🪴 a12 a<12,12,12,$>\nz');
    expect(findSourceMatches('🪴', '(?=)|$', true)).toEqual([{ start: 0, end: 0 }, { start: 2, end: 2 }]);
    expect(sourceReplacement(text, expression, true, 'X')).toBe('🪴 aX aX\nz');
    expect(sourceReplacement(text, '', false, 'X')).toBe(text);
    expect(() => findSourceMatches(text, '[', true)).toThrow();
  });

  it('indexes nested headings and multi-key citations, ignoring escaped, literal and commented commands', () => {
    const source = [
      '\\\\section{fake} % \\section{fake}', '\\verb|\\section{fake}|', '\\begin{verbatim*}',
      '\\section{fake}', '\\end{verbatim*}', '\\section* [short {]}] % gap',
      '{Long {title}}', '\\subsection{unfinished', '\\section{Recovered}',
      '\\label{x}\\ref{x}\\eqref{x}\\bibitem{k}\\citep[p. 4]{j, k}',
    ].join('\r\n');
    const { headings, links } = documentOutline(source);
    expect(headings.map(h => h.name)).toEqual(['Long {title}', 'Recovered']);
    expect(currentHeading(headings, 0)).toBeUndefined();
    expect(currentHeading(headings, source.length)?.name).toBe('Recovered');
    const label = links.find(l => l.command === 'label');
    expect(relatedLinks(links, label.start).map(l => l.command)).toEqual(['ref', 'eqref']);
    expect(relatedLinks(links, links.at(-1).keyStart).map(l => l.command)).toEqual(['bibitem']);
    expect(relatedLinks(links, links.at(-2).keyStart)).toEqual([]);
    expect(relatedLinks(links, source.length)).toEqual([]);
  });

  it('fuzzes regex edits and original offsets in mixed Unicode sources', () => {
    const char = fc.constantFrom('a', 'b', '🪴', '\n', '\r', '$', '{', '\\', '|', '\u0301');
    const text = fc.array(char, { maxLength: 80 }).map(chars => chars.join(''));
    fc.assert(fc.property(text, fc.constantFrom('a+', '(?=a)', '^', '(a)(b?)', '🪴|\\p{M}', '(?<=a)b', '$'), text, (source, query, replacement) => {
      const matches = findSourceMatches(source, query, true);
      const expected = source.replace(new RegExp(query, 'gmu'), () => replacement);
      const edited = matches.reduceRight((result, { start, end }) =>
        result.slice(0, start) + replacement + result.slice(end), source);
      expect(edited).toBe(expected);
      for (const { start, end } of matches) {
        const offsets = sourceOffsets(source);
        expect(offsets.toDisplay(start)).toBe(source.slice(0, start).replace(/\r\n?/g, '\n').length);
        expect(end).toBeGreaterThanOrEqual(start);
      }
    }), { seed: 15122026, numRuns: 700 });
  });

  it('fuzzes exact heading and label offsets with ignored lookalikes between live commands', () => {
    const title = fc.string({ unit: fc.constantFrom('A','β','🪴',' ','4'), minLength: 1, maxLength: 12 });
    const block = fc.record({ title, level: fc.constantFrom('part', 'chapter', 'section', 'subsection', 'paragraph'),
      noise: fc.constantFrom('% \\section{fake}\r\n', '\\verb|\\label{x}|', '\\begin{minted}{tex}\\section{x}\\end{minted}'), eol: fc.constantFrom('\r\n','\n','\r') });
    fc.assert(fc.property(fc.array(block, { maxLength: 20 }), blocks => {
      let source = '';
      const expected = [];
      for (const [index, b] of blocks.entries()) {
        source += b.noise + b.eol;
        const heading = '\\' + b.level + '*[short]{' + b.title + '}';
        expected.push({ start: source.length, heading });
        source += heading + '\\label{k' + index + '}' + b.eol;
      }
      const { headings, links } = documentOutline(source);
      expect(headings.map(h => ({ start: h.start, heading: source.slice(h.start, h.end) }))).toEqual(expected);
      expect(links.map(l => source.slice(l.keyStart, l.keyEnd))).toEqual(blocks.map((_, i) => 'k' + i));
    }), { seed: 15122026, numRuns: 500 });
  });
});
