import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { absorb, createHistory, editOf, openHistory, record, recordTyping, renameHistories, replay, travel } from '../../src/features/source/fileHistory';

const step = (h, source, options = {}) => record(h, { source, html: null, selection: null }, { pane: 'visual', ...options });
const move = (h, direction) => travel(h, direction, null, entry => entry.source !== h.now.source);
const undo = h => { const entry = move(h, 'undo'); return entry && entry.source; };
const redo = h => { const entry = move(h, 'redo'); return entry && entry.source; };

describe('one file', () => {
  it('matches a plain list of versions for any mix of edits, undo and redo', () => {
    fc.assert(fc.property(fc.array(fc.oneof(fc.string({ maxLength: 6 }), fc.constantFrom('<undo>', '<redo>')), { maxLength: 60 }), actions => {
      const h = createHistory('start');
      let versions = ['start'];
      let at = 0;
      for (const action of actions) {
        if (action === '<undo>') {
          expect(undo(h)).toBe(at ? versions[--at] : null);
        } else if (action === '<redo>') {
          expect(redo(h)).toBe(at < versions.length - 1 ? versions[++at] : null);
        } else if (action !== versions[at]) {
          step(h, action);
          versions = [...versions.slice(0, at + 1), action];
          at++;
        }
        expect(h.now.source).toBe(versions[at]);
        expect(h.seen).toBe(versions[at]);
      }
    }), { seed: 20261223, numRuns: 500 });
  });

  it('groups typing in one place and starts a step after a pause, a new line, a move or another kind of edit', () => {
    const h = createHistory('ab');
    let text = 'ab';
    let time = 0;
    const type = (at, inserted, { removed = 0, wait = 100, kind = 'insertText' } = {}) => {
      text = text.slice(0, at) + inserted + text.slice(at + removed);
      time += wait;
      recordTyping(h, text, kind, at + inserted.length, time);
      return h.undo.length;
    };
    expect([type(1, 'x'), type(2, 'x'), type(3, 'y')]).toEqual([1, 1, 1]);
    expect(type(4, 'z', { wait: 1500 })).toBe(2);
    expect(type(5, '\n', { kind: 'insertLineBreak' })).toBe(3);
    expect([type(6, 'q'), type(7, 'r')]).toEqual([4, 4]);
    expect(type(0, 's')).toBe(5);
    expect([type(0, '', { removed: 1, kind: 'deleteContentBackward' }), type(7, '', { removed: 1, kind: 'deleteContentBackward' }),
      type(6, '', { removed: 1, kind: 'deleteContentBackward' })]).toEqual([6, 7, 7]);
    expect(type(1, 'paste', { kind: 'insertFromPaste' })).toBe(8);
    for (const expected of ['axxyz\nb', 'axxyz\nqrb', 'saxxyz\nqrb', 'axxyz\nqrb', 'axxyz\nb', 'axxyzb', 'axxyb', 'ab']) expect(undo(h)).toBe(expected);
    expect(undo(h)).toBeNull();
  });

  it('typing keeps the exact line endings of the file in its history', () => {
    const h = createHistory('a\r\nb\r\n');
    recordTyping(h, 'ax\nb\n', 'insertText', 2, 0);
    recordTyping(h, 'axy\nb\n', 'insertText', 3, 10);
    expect(undo(h)).toBe('a\r\nb\r\n');
    expect(redo(h)).toBe('axy\nb\n');
  });

  it('drops the oldest steps at the limit', () => {
    const h = createHistory('0');
    for (let i = 1; i <= 150; i++) step(h, String(i));
    let last;
    for (let text; (text = undo(h)) !== null;) last = text;
    expect(last).toBe('50');
  });
});

describe('changes from elsewhere', () => {
  it('stay through undo and redo of every step that is somewhere else in the text', () => {
    // Our lines and theirs alternate, so an edit of one never touches the other.
    const edits = fc.array(fc.record({ theirs: fc.boolean(), line: fc.nat(2), text: fc.string({ unit: fc.constantFrom('a', 'b', '𝛼', '\\', ' '), maxLength: 5 }) }), { maxLength: 25 });
    fc.assert(fc.property(edits, actions => {
      const own = ['o', 'o', 'o'];
      const theirs = ['t', 't', 't'];
      const write = () => own.map((line, i) => `[${line}]\n(${theirs[i]})\n`).join('');
      const h = createHistory(write());
      const states = [[...own]];
      for (const { theirs: outside, line, text } of actions) {
        const target = outside ? theirs : own;
        if (target[line] === text) continue;
        target[line] = text;
        if (outside) absorb(h, write());
        else { step(h, write()); states.push([...own]); }
      }
      const check = direction => state => {
        const entry = move(h, direction);
        own.splice(0, 3, ...state);
        expect(entry?.source).toBe(write());
      };
      states.slice(0, -1).reverse().forEach(check('undo'));
      expect(move(h, 'undo')).toBeNull();
      states.slice(1).forEach(check('redo'));
      expect(move(h, 'redo')).toBeNull();
    }), { seed: 20261223, numRuns: 500 });
  });

  it('are never lost, wherever they are', () => {
    const word = fc.string({ unit: fc.constantFrom('a', 'b', '\n'), maxLength: 8 });
    fc.assert(fc.property(word, fc.array(word, { maxLength: 6 }), fc.nat(60), fc.nat(4), (start, steps, at, removed) => {
      const h = createHistory(start);
      for (const text of steps) if (text !== h.now.source) step(h, text);
      const now = h.now.source;
      const from = Math.min(at, now.length);
      absorb(h, now.slice(0, from) + '<THEIRS>' + now.slice(from + removed));
      while (h.undo.length) expect(undo(h)).toContain('<THEIRS>');
      while (h.redo.length) expect(redo(h)).toContain('<THEIRS>');
    }), { seed: 20261223, numRuns: 500 });
  });

  it('keep the drawn page of older steps when only the preamble changed', () => {
    const doc = (setup, body) => `\\documentclass{article}\n${setup}\\begin{document}\n${body}\n\\end{document}`;
    const h = createHistory(doc('', 'one'));
    h.now.html = '<p>one</p>';
    record(h, { source: doc('', 'two'), html: '<p>two</p>', selection: null }, { pane: 'visual' });
    absorb(h, doc('\\usepackage{tikz}\n', 'two'));
    expect(h.undo[0]).toMatchObject({ source: doc('\\usepackage{tikz}\n', 'one'), html: '<p>one</p>' });
    absorb(h, doc('\\usepackage{tikz}\n', 'two') + '\n% end');
    expect(h.undo[0]).toMatchObject({ source: doc('\\usepackage{tikz}\n', 'one') + '\n% end', html: null });
  });
});

describe('changes to the root file', () => {
  const setup = (margin, extra = '', body = 'Text') => `\\documentclass{article}\n\\usepackage[margin=${margin}]{geometry}\n${extra}\\begin{document}\n${body}\n\\end{document}\n`;

  it('are taken back alone when the file changed around them, and not at all when their place is gone', () => {
    expect(replay(setup('2in'), setup('2in'), setup('1in'))).toBe(setup('1in'));
    expect(replay(setup('2in', '', 'New text'), setup('2in'), setup('1in'))).toBe(setup('1in', '', 'New text'));
    expect(replay('% Title\n' + setup('2in', '', 'New text'), setup('2in'), setup('1in'))).toBe('% Title\n' + setup('1in', '', 'New text'));
    expect(replay(setup('3in'), setup('2in'), setup('1in'))).toBeNull();
    const link = '\\usepackage{hyperref}\n';
    expect(replay('% Title\n' + setup('1in', link, 'New'), setup('1in', link), setup('1in'))).toBe('% Title\n' + setup('1in', '', 'New'));
    expect(replay('% Title\n' + setup('1in', '', 'New'), setup('1in', link), setup('1in'))).toBeNull();
  });

  it('join within a step, and follow a renamed file', () => {
    const h = createHistory('a');
    step(h, 'b', { rootChange: { path: 'main.tex', before: '1', after: '2' } });
    step(h, 'c', { continues: true, rootChange: { path: 'main.tex', before: '2', after: '3' } });
    expect(h.undo).toHaveLength(1);
    // The files trade places, so a new path is also an old one.
    const other = createHistory('z');
    const histories = new Map([['one.tex', h], ['two.tex', other]]);
    renameHistories(histories, new Map([['main.tex', 'book.tex'], ['one.tex', 'two.tex'], ['two.tex', 'one.tex']]));
    expect([...histories]).toEqual([['two.tex', h], ['one.tex', other]]);
    expect(histories.get('two.tex').undo[0].rootChange).toEqual({ path: 'book.tex', before: '1', after: '3' });
  });
});

it('finds the changed text without splitting a character in two', () => {
  fc.assert(fc.property(fc.string({ unit: 'grapheme', maxLength: 12 }), fc.string({ unit: 'grapheme', maxLength: 12 }), (a, b) => {
    const { start, removed, inserted } = editOf(a, b);
    expect(a.slice(0, start) + inserted + a.slice(start + removed.length)).toBe(b);
    expect([removed, inserted].every(text => text.isWellFormed())).toBe(true);
  }), { seed: 20261223, numRuns: 1000 });
});

it('forgets the files used longest ago when a project needs too much memory', () => {
  const histories = new Map();
  const big = 'x'.repeat(5 * 1024 * 1024);
  for (const path of ['a', 'b', 'c', 'd', 'e']) {
    const h = openHistory(histories, path, big);
    step(h, big + 1);
    step(h, big + 2);
  }
  expect([...histories.keys()]).not.toContain('a');
  expect(histories.get('e').undo).toHaveLength(2);
});
