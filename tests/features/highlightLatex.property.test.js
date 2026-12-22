// @vitest-environment node
import { describe, expect, it } from 'vitest';
import fc from 'fast-check';
import { highlightLatex } from '../../src/features/source/highlightLatex';

const run = (property) => fc.assert(property, { seed: 20261221, numRuns: 500 });
const eol = fc.constantFrom('\n', '\r\n', '\r');
const prose = fc.string({ unit: 'grapheme', maxLength: 30 });
const syntax = fc.constantFrom('\\section*{', '}', '\\', '\\%', '\\$', '%', '$', '$$', '\\[', '\\)', '\\verb|', '\\begin{minted}', '\\end{minted}', '<>&', '\t');
const noise = fc.array(fc.oneof(syntax, prose), { maxLength: 20 }).map((parts) => parts.join('').replace(/[\r\n]/g, ' '));
const tokensOf = (source, type) => highlightLatex(source).filter((token) => token.type === type).map((token) => token.text);

describe('LaTeX highlighting properties', () => {
  it('keeps every code unit of arbitrary and incomplete source in order', () => {
    run(fc.property(fc.array(fc.oneof(syntax, eol, prose, fc.string({ unit: 'binary', maxLength: 30 })), { maxLength: 60 }), (parts) => {
      const source = parts.join('');
      const tokens = highlightLatex(source);
      expect(tokens.map(({ text }) => text).join('')).toBe(source);
      expect(tokens.every(({ text }) => text.length > 0)).toBe(true);
    }));
  });

  it('does not start a comment after an odd number of backslashes', () => {
    run(fc.property(fc.integer({ min: 0, max: 20 }), noise, eol, (slashes, content, newline) => {
      const line = '\\'.repeat(slashes) + '%';
      const payload = content.replace(/[\\%]/g, ' ');
      const comment = `${line}${payload}${newline}\\section{Visible}`;
      expect(tokensOf(comment, 'command').at(-1)).toBe('\\section');
      expect(tokensOf(comment, 'comment')).toEqual(slashes % 2 === 0 ? [`%${payload}`] : []);
    }));
  });

  it('keeps astral characters whole in escaped symbols and verbatim delimiters', () => {
    const astral = fc.integer({ min: 0x10000, max: 0x10ffff }).map((cp) => String.fromCodePoint(cp));
    run(fc.property(astral, noise, fc.boolean(), (delimiter, body, starred) => {
      const verb = `\\verb${starred ? '*' : ''}${delimiter}${body.split(delimiter).join('')}${delimiter}`;
      expect(highlightLatex(`\\${delimiter}! ${verb}`)).toEqual([
        { type: 'command', text: `\\${delimiter}` },
        { type: 'text', text: '! ' },
        { type: 'literal', text: verb },
      ]);
    }));
  });

  it('ignores TeX syntax inside literal environments and resumes after the close', () => {
    const environment = fc.constantFrom('verbatim', 'verbatim*', 'Verbatim', 'lstlisting', 'minted');
    run(fc.property(environment, noise, eol, (name, body, newline) => {
      const literal = `${newline}${body.replaceAll(`\\end{${name}}`, '')}${newline}`;
      const source = `\\begin{${name}}${literal}\\end{${name}} ordinary`;
      expect(tokensOf(source, 'literal')).toEqual([literal]);
      expect(tokensOf(source, 'environment')).toEqual([name, name]);
      expect(tokensOf(source, 'comment')).toEqual([]);
      expect(tokensOf(source, 'math')).toEqual([]);
      expect(tokensOf(source, 'text').at(-1)).toBe(' ordinary');
    }));
  });

  it('resumes normal coloring after adjacent inline and display math', () => {
    const math = fc.string({ unit: fc.constantFrom('x', 'β', '+', '-', '0', ' ', '_', '^'), minLength: 1, maxLength: 30 });
    run(fc.property(math, math, (inline, display) => {
      const combined = `$${inline}$$$${display}$$`;
      expect(highlightLatex(`${combined} ordinary`)).toEqual([
        { type: 'math', text: combined },
        { type: 'text', text: ' ordinary' },
      ]);
    }));
  });

  it('limits unfinished inline math to its paragraph without breaking display math', () => {
    const inline = fc.constantFrom('$', '\\(');
    const paragraph = fc.tuple(eol, fc.constantFrom('', ' ', '\t', ' \t '), eol)
      .filter(([first, space, last]) => first + space + last !== '\r\n')
      .map((parts) => parts.join(''));
    run(fc.property(inline, paragraph, (open, gap) => {
      expect(tokensOf(`${open}x${gap}next paragraph`, 'text')).toEqual(['next paragraph']);
      expect(tokensOf(`\\[x${gap}y\\] ordinary`, 'math')).toEqual([`\\[x${gap}y\\]`]);
    }));
  });
});
