import { it, expect } from 'vitest';
import fc from 'fast-check';
import { matchSlashCommands, slashCommandRange } from '../../src/lib/slashCommands';

function select(source, prefix, { wrapper = 'span', end = prefix.length } = {}) {
  const root = document.createElement('div');
  const p = document.createElement('p');
  const inline = document.createElement(wrapper);
  inline.textContent = prefix;
  p.append(...source, inline);
  root.append(p);
  document.body.replaceChildren(root);
  const selection = window.getSelection();
  const range = document.createRange();
  range.setStart(inline.firstChild, end);
  range.collapse(true);
  selection.removeAllRanges();
  selection.addRange(range);
  return { selection, root };
}

it('exhaustively checks the trigger and replacement range on a bounded paragraph model', () => {
  // Every leading-node state, editing context, and caret position of the four sample tokens.
  for (const previous of ['', 'text', 'img', 'br']) {
    for (const wrapper of ['span', 'strong', 'code', 'a']) {
      for (const token of ['/', '/Co', '//', 'a/']) {
        for (let end = 0; end <= token.length; end++) {
          const before = ['br', 'img'].includes(previous) ? document.createElement(previous) : document.createTextNode(previous);
          const { selection, root } = select([before], token, { wrapper, end });
          const result = slashCommandRange(root, selection);
          const typed = token.slice(0, end);
          const valid = !previous && ['span', 'strong'].includes(wrapper) && /^\/[a-z]*$/i.test(typed);
          expect(Boolean(result)).toBe(valid);
          if (valid) {
            expect(result.query).toBe(typed.slice(1));
            result.prefix.deleteContents();
            expect(root.textContent).toBe(token.slice(end));
          }
        }
      }
    }
  }
});

it('preserves arbitrary trailing text when generated prefixes are accepted', () => {
  const query = fc.array(fc.constantFrom('E', 'a', 'q', 'p', ' '), { maxLength: 15 }).map(s => s.join(''));
  fc.assert(fc.property(query, fc.string(), (letters, suffix) => {
    const { root, selection } = select([], '/' + letters + suffix, { end: letters.length + 1 });
    slashCommandRange(root, selection).prefix.deleteContents();
    expect(root.textContent).toBe(suffix);
  }), { seed: 85387 });
});

it('fuzzes filtering against the three command labels', () => {
  fc.assert(fc.property(fc.oneof(fc.string(), fc.constantFrom('co', 'CODE', 'p', 'e', 'page ', 'code b', '')), query => {
    const expected = ['Equation', 'Code block', 'Page break'].filter(label =>
      label.slice(0, query.length).toLowerCase() === query.toLowerCase());
    expect(matchSlashCommands(query)).toEqual(expected);
  }), { seed: 72881, numRuns: 200 });
});

it('ignores a selected or detached range and a noneditable widget', () => {
  const { selection, root } = select([], '/code');
  const span = root.querySelector('span');
  span.contentEditable = 'false';
  span.setAttribute('contenteditable', 'false');
  expect(slashCommandRange(root, selection)).toBeNull();
  span.removeAttribute('contenteditable');
  selection.extend(span.firstChild, 0);
  expect(slashCommandRange(root, selection)).toBeNull();
  selection.collapse(span.firstChild, 1);
  expect(slashCommandRange(document.createElement('div'), selection)).toBeNull();
});
