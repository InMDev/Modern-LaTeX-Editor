import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { absorb, amend, createHistory, openHistory, record, recordTyping, renameHistories, travel } from '../../src/features/source/fileHistory';

const seed = Number(process.env.TEXURE_FUZZ_SEED ?? 20261224);
const MB = 1024 * 1024;
const step = (h, source, options = {}) => record(h, { source, html: null, selection: null }, { pane: 'visual', ...options });
const move = (h, direction) => travel(h, direction, null, entry => entry.source !== h.now.source);
const drain = (h, direction) => {
  const texts = [];
  for (let entry; (entry = move(h, direction));) texts.push(entry.source);
  return texts;
};
const shown = text => text.replace(/\r\n/g, '\n').length;

// A file is six places with a line of its own between them: three that its author edits and three that other files write.
// Undo has to give the author's places their earlier text and leave what others wrote, so a state can be written down
// without any text comparison.
const PLACES = 3;
const EOL = { lf: '\n', crlf: '\r\n' };
const write = ({ own, theirs }, eol) => own.map((text, i) => `[${text}]${eol}%${i}${eol}(${theirs[i]})${eol}`).join('');

function modelFile(eol) {
  return { eol, states: [{ own: ['o', 'o', 'o'], theirs: ['A', 'B', 'C'] }], at: 0 };
}
const nowOf = model => model.states[model.at];
const textOf = model => write(nowOf(model), model.eol);
// Others wrote `text` at a place. It stays there in every state, up to the state `last`.
function others(model, place, text, last = model.states.length - 1) {
  model.states = model.states.map((state, i) => i > last ? state : { ...state, theirs: state.theirs.with(place, text) });
}
function author(model, state) {
  model.states = [...model.states.slice(0, model.at + 1), state];
  model.at++;
}

const place = fc.nat(PLACES - 1);
const words = eol => fc.string({ unit: fc.constantFrom('a', 'b', ' ', '\\', '𝛼', '𝛽', '😀', eol), maxLength: 5 });
const action = fc.oneof(
  { weight: 4, arbitrary: fc.record({ kind: fc.constant('edit'), place, crlf: words('\r\n'), lf: words('\n') }) },
  { weight: 3, arbitrary: fc.record({ kind: fc.constant('type'), place, text: fc.constantFrom('a', 'é', '𝛼', 'word') }) },
  { weight: 2, arbitrary: fc.record({ kind: fc.constant('edit with a package'), place }) },
  { weight: 3, arbitrary: fc.record({ kind: fc.constant('outside'), place }) },
  { weight: 5, arbitrary: fc.record({ kind: fc.constant('undo'), keep: fc.boolean() }) },
  { weight: 3, arbitrary: fc.record({ kind: fc.constant('redo') }) },
  { weight: 2, arbitrary: fc.record({ kind: fc.constant('open'), file: fc.nat(2) }) },
  { weight: 1, arbitrary: fc.record({ kind: fc.constant('rename'), file: fc.nat(2) }) },
);

it('matches a model of the places in three files, for any mix of steps, outside changes, undo, redo, renames and visits', () => {
  const done = {};
  fc.assert(fc.property(fc.array(action, { minLength: 15, maxLength: 60 }), actions => {
    const files = ['lf', 'crlf', 'lf'].map((eol, i) => ({ path: `${i}.tex`, model: modelFile(EOL[eol]) }));
    const histories = new Map();
    let fresh = 0;
    let time = 0;
    let open = files[0];
    // One code point that shares its first half with all the others.
    const next = () => String.fromCodePoint(0x1d400 + fresh++);
    // The editor of a file tells its history about the text that it finds.
    const visit = file => {
      open = file;
      const h = openHistory(histories, file.path, textOf(file.model));
      absorb(h, textOf(file.model));
      return h;
    };
    let h = visit(open);
    for (const { kind, ...a } of actions) {
      const { model } = open;
      const now = nowOf(model);
      done[kind] = (done[kind] ?? 0) + 1;
      if (kind === 'edit') {
        const own = now.own.with(a.place, model.eol === '\n' ? a.lf : a.crlf);
        if (own[a.place] === now.own[a.place]) continue;
        author(model, { ...now, own });
        step(h, textOf(model));
      } else if (kind === 'type') {
        const own = now.own.with(a.place, now.own[a.place] + a.text);
        author(model, { ...now, own });
        const text = textOf(model);
        const before = write({ own: own.slice(0, a.place), theirs: now.theirs }, model.eol);
        const caret = `${before}[${own[a.place]}`.length;
        recordTyping(h, text, 'insertText', shown(text.slice(0, caret)), time += 2000);
      } else if (kind === 'edit with a package') {
        author(model, { own: now.own.with(a.place, now.own[a.place] + '.'), theirs: now.theirs.with(a.place, next()) });
        step(h, textOf(model));
      } else if (kind === 'outside') {
        // Any file can be written to. Its history hears of it when it is opened, or at once when it is open.
        const file = files[(files.indexOf(open) + fresh++) % files.length];
        others(file.model, a.place, next());
        if (file === open) absorb(h, textOf(model));
      } else if (kind === 'undo') {
        const from = nowOf(model);
        const entry = move(h, 'undo');
        expect(entry?.source ?? null).toBe(model.at ? write(model.states[model.at - 1], model.eol) : null);
        if (!entry) continue;
        model.at--;
        const changed = from.theirs.findIndex((text, i) => text !== nowOf(model).theirs[i]);
        if (a.keep && changed >= 0) {
          others(model, changed, from.theirs[changed], model.at);
          amend(h, entry, textOf(model));
          done.amend = (done.amend ?? 0) + 1;
        }
      } else if (kind === 'redo') {
        const more = model.at < model.states.length - 1;
        expect(move(h, 'redo')?.source ?? null).toBe(more ? write(model.states[model.at + 1], model.eol) : null);
        if (more) model.at++;
      } else if (kind === 'open') h = visit(files[a.file]);
      else {
        const file = files[a.file];
        const to = `renamed-${fresh++}.tex`;
        renameHistories(histories, new Map([[file.path, to]]));
        file.path = to;
      }
      expect([h.now.source, h.seen]).toEqual(Array(2).fill(textOf(open.model)));
    }
    for (const file of files) {
      const history = visit(file);
      const texts = file.model.states.map(state => write(state, file.model.eol));
      const { at } = file.model;
      expect(drain(history, 'redo')).toEqual(texts.slice(at + 1));
      expect(drain(history, 'undo')).toEqual(texts.slice(0, -1).reverse());
      expect(drain(history, 'redo')).toEqual(texts.slice(1));
    }
  }), { seed, numRuns: 1500 });
  for (const kind of ['edit', 'type', 'edit with a package', 'outside', 'undo', 'redo', 'open', 'rename', 'amend']) expect(done[kind], kind).toBeGreaterThan(500);
}, 30_000);

it('writes a package once when a step that is made again and another file both add it', () => {
  const root = (packages, body) => `\\documentclass{article}\n${packages.map(name => `\\usepackage{${name}}\n`).join('')}\\begin{document}\n${body}\n\\end{document}\n`;
  const h = createHistory(root([], 'Text'));
  step(h, root(['hyperref'], '\\href{a}{Text}'));
  move(h, 'undo');
  absorb(h, root(['graphicx', 'hyperref'], 'Text'));
  expect(move(h, 'redo').source).toBe(root(['graphicx', 'hyperref'], '\\href{a}{Text}'));
  expect(move(h, 'undo').source).toBe(root(['graphicx', 'hyperref'], 'Text'));
});

describe('outside changes at any place', () => {
  // The text as a list of characters that must stay whole: a line ending, a surrogate pair or a mark written by others.
  const atoms = fc.array(fc.constantFrom('a', 'b', '\r\n', '𝛼', '𝛽', '😀'), { maxLength: 8 });
  const edit = fc.record({ kind: fc.constantFrom('own', 'own', 'own', 'outside', 'outside', 'undo', 'undo', 'redo', 'keep'), at: fc.nat(40), removed: fc.nat(5), text: atoms });
  const isMark = atom => /^\p{Co}$/u.test(atom);
  const split = text => text.match(/\r\n|[^]/gu) ?? [];

  it('survive every later undo and redo, which never cut a character or a line ending in two', () => {
    let steps = 0;
    let marked = 0;
    fc.assert(fc.property(atoms, fc.array(edit, { minLength: 5, maxLength: 40 }), (start, edits) => {
      const h = createHistory(start.join(''));
      let marks = [];
      const check = () => {
        for (const { source } of [h.now, ...h.undo, ...h.redo]) {
          expect(source.isWellFormed()).toBe(true);
          expect(source).not.toMatch(/\r(?!\n)|(?<!\r)\n/);
          expect(split(source).filter(isMark).sort()).toEqual(marks);
        }
      };
      for (const { kind, at, removed, text } of edits) {
        const now = split(h.now.source);
        const from = Math.min(at, now.length);
        // Replaces characters up to the next mark, so that nobody moves a mark or takes one away.
        const free = now.slice(from, from + removed).findIndex(isMark);
        const length = free < 0 ? removed : free;
        if (kind === 'undo' || kind === 'redo') move(h, kind);
        else if (kind === 'keep') {
          // Part of the step stays behind, as a package does that another file needs.
          const entry = move(h, 'undo');
          if (entry) {
            const mark = String.fromCodePoint(0x100000 + marks.length);
            const kept = split(entry.source).toSpliced(at, 0, mark).join('');
            amend(h, entry, kept);
            h.redo = [];
            marks = [...marks, mark].sort();
          }
        } else if (kind === 'outside') {
          const mark = String.fromCodePoint(0x100000 + marks.length);
          absorb(h, now.toSpliced(from, length, mark, ...text).join(''));
          marks = [...marks, mark].sort();
          marked++;
        } else {
          const next = now.toSpliced(from, length, ...text).join('');
          if (next !== h.now.source) step(h, next);
        }
        steps++;
        check();
      }
      drain(h, 'redo');
      const top = h.now.source;
      const down = drain(h, 'undo');
      const bottom = h.now.source;
      expect(drain(h, 'redo')).toEqual(down.length ? [...down.slice(0, -1).reverse(), top] : []);
      expect(h.now.source).toBe(top);
      drain(h, 'undo');
      expect(h.now.source).toBe(bottom);
    }), { seed, numRuns: 1200 });
    expect(steps).toBeGreaterThan(10_000);
    expect(marked).toBeGreaterThan(1500);
  }, 30_000);
});

describe('typing', () => {
  const key = fc.record({ kind: fc.constantFrom('go on', 'go on', 'go on', 'go on', 'pause', 'Enter', 'move', 'Backspace', 'Delete', 'paste'),
    char: fc.constantFrom('a', 'b', ' ', '𝛼', '😀'), to: fc.nat(1000) });

  it('stops where the writer paused, moved, began a line or changed to another kind of edit, and nowhere else', () => {
    let keys = 0;
    let joined = 0;
    fc.assert(fc.property(fc.constantFrom('\n', '\r\n'), fc.array(key, { minLength: 5, maxLength: 60 }), (eol, presses) => {
      const start = ['x', eol, 'y', eol, 'z'];
      const h = createHistory(start.join(''));
      let text = start;
      let caret = 1;
      let time = 0;
      let previous = null;
      const stops = [];
      for (const { kind, char, to } of presses) {
        time += kind === 'pause' ? 1500 : 60;
        if (kind === 'move') caret = to % (text.length + 1);
        const type = kind === 'Backspace' ? 'deleteContentBackward' : kind === 'Delete' ? 'deleteContentForward' :
          kind === 'Enter' ? 'insertLineBreak' : kind === 'paste' ? 'insertFromPaste' : 'insertText';
        const next = [...text];
        const at = kind === 'Backspace' ? caret - 1 : caret;
        if (type.startsWith('delete')) {
          if (at < 0 || at >= text.length) continue;
          next.splice(at, 1);
        } else next.splice(at, 0, kind === 'Enter' ? eol : kind === 'paste' ? 'pasted' : char);
        const place = type.startsWith('delete') ? at : at + 1;
        const goesOn = previous && type === previous.type && previous.place === caret && kind !== 'pause' && kind !== 'Enter' && kind !== 'paste';
        if (goesOn) joined++;
        else stops.push(text.join(''));
        recordTyping(h, next.join(''), type, shown(next.slice(0, place).join('')), time);
        text = next;
        caret = place;
        previous = { type, place };
        keys++;
      }
      expect(h.undo.map(entry => entry.source)).toEqual(stops);
      const end = text.join('');
      // Typing a letter and deleting it again are two steps that lead to texts seen before.
      expect(drain(h, 'undo').at(-1) ?? end).toBe(stops[0] ?? end);
      if (stops.length) expect(h.now.source).toBe(start.join(''));
      drain(h, 'redo');
      expect(h.now.source).toBe(end);
    }), { seed, numRuns: 1200 });
    expect(keys).toBeGreaterThan(10_000);
    expect(joined).toBeGreaterThan(2000);
  });
});

describe('memory', () => {
  const bytes = ({ undo, redo }) => [...undo, ...redo].reduce((sum, { source, html, rootChange }) =>
    sum + 2 * (source.length + (html?.length ?? 0) + (rootChange ? rootChange.before.length + rootChange.after.length : 0)), 0);
  const large = fc.record({ kind: fc.constantFrom('step', 'step', 'step', 'page', 'root', 'undo', 'redo', 'open'), size: fc.integer({ min: 1, max: 3 * MB }), file: fc.nat(4) });

  it('stays within 32 MB for a file and 64 MB for a project, and undo goes on working', () => {
    let steps = 0;
    let dropped = 0;
    fc.assert(fc.property(fc.array(large, { minLength: 40, maxLength: 80 }), actions => {
      const histories = new Map();
      const texts = new Map();
      let path = '0.tex';
      let h = openHistory(histories, path, '');
      let count = 0;
      for (const { kind, size, file } of actions) {
        const text = 'x'.repeat(size) + count++;
        const before = h.undo.length;
        if (kind === 'step') step(h, text);
        else if (kind === 'page') record(h, { source: text, html: text, selection: null }, { pane: 'visual' });
        else if (kind === 'root') step(h, `${count}`, { rootChange: { path: 'main.tex', before: text, after: text + '!' } });
        else if (kind === 'undo' || kind === 'redo') move(h, kind);
        else {
          texts.set(path, h.now.source);
          path = `${file}.tex`;
          h = openHistory(histories, path, texts.get(path) ?? '');
          expect(h.now.source).toBe(texts.get(path) ?? '');
          expect([...histories.values()].reduce((sum, item) => sum + bytes(item), 0)).toBeLessThanOrEqual(64 * MB);
        }
        if (h.undo.length <= before && ['step', 'page', 'root'].includes(kind)) dropped++;
        expect(bytes(h), kind).toBeLessThanOrEqual(32 * MB);
        steps++;
      }
    }), { seed, numRuns: 12 });
    expect(steps).toBeGreaterThan(400);
    expect(dropped).toBeGreaterThan(20);
  });

  it('stays within the limit when others make every step of a file larger', () => {
    const h = createHistory('0');
    for (let i = 1; i <= 100; i++) step(h, String(i));
    absorb(h, '100' + 'y'.repeat(MB));
    expect(bytes(h)).toBeLessThanOrEqual(32 * MB);
    expect(move(h, 'undo').source).toBe('99' + 'y'.repeat(MB));
  });

  it('keeps the last hundred steps, also after going back and forth', () => {
    fc.assert(fc.property(fc.integer({ min: 101, max: 260 }), fc.nat(120), fc.nat(120), (steps, back, forth) => {
      const h = createHistory('0');
      for (let i = 1; i <= steps; i++) step(h, String(i));
      let at = steps;
      for (let i = 0; i < back; i++) at -= move(h, 'undo') ? 1 : 0;
      for (let i = 0; i < forth; i++) at += move(h, 'redo') ? 1 : 0;
      expect(h.now.source).toBe(String(at));
      drain(h, 'undo');
      expect(h.now.source).toBe(String(steps - 100));
      drain(h, 'redo');
      expect(h.now.source).toBe(String(steps));
    }), { seed, numRuns: 60 });
  });
});
