import { afterEach, expect, it, vi } from 'vitest';
import fc from 'fast-check';
import { codeBlockToDelete, moveAcrossCodeBlock } from '../../src/lib/codeBlockEditing';

function documentWithBlocks() {
  const root = document.createElement('div');
  const widget = '<div contenteditable="false" class="texure-codeblock"><textarea></textarea><select></select></div>';
  root.innerHTML = widget + '<p><b><i></i></b></p>' + widget;
  return root;
}

it('only deletes the adjacent block at the outer edge of a styled text run', () => {
  const root = documentWithBlocks();
  const text = document.createTextNode('');
  root.querySelector('i').append(text);
  const range = document.createRange();
  const visible = fc.string({ unit: fc.constantFrom('a', '👋', ' ', '\n', '\u00a0', 'é', '字'), maxLength: 25 });
  fc.assert(fc.property(visible, visible, (before, after) => {
    text.data = before + after;
    range.setStart(text, before.length);
    range.collapse(true);
    expect(codeBlockToDelete(root, root, range, true)).toBe(before ? null : root.firstChild);
    expect(codeBlockToDelete(root, root, range, false)).toBe(after ? null : root.lastChild);
  }), { seed: 20261222, numRuns: 250 });
});

it('deletes a whole selected block and leaves a larger selection to the browser', () => {
  const root = documentWithBlocks();
  const range = document.createRange();
  range.selectNode(root.firstChild);
  expect(codeBlockToDelete(root, root, range, false)).toBe(root.firstChild);
  range.setEndAfter(root.lastChild);
  expect(codeBlockToDelete(root, root, range, true)).toBeNull();
  range.selectNodeContents(root.firstChild);
  range.collapse(true);
  expect(codeBlockToDelete(root, root, range, false)).toBeNull();
  range.selectNodeContents(document.createElement('p'));
  expect(codeBlockToDelete(root, root, range, true)).toBeNull();
});

it('respects the direction at a root caret and an empty paragraph with a placeholder break', () => {
  const root = documentWithBlocks();
  const paragraph = root.querySelector('p');
  paragraph.innerHTML = '<br>';
  const range = document.createRange();
  range.setStartBefore(root.lastChild);
  range.collapse(true);
  expect(codeBlockToDelete(root, root, range, true)).toBeNull();
  expect(codeBlockToDelete(root, root, range, false)).toBe(root.lastChild);
  range.setStart(paragraph, 0);
  range.collapse(true);
  expect(codeBlockToDelete(root, root, range, true)).toBe(root.firstChild);
  expect(codeBlockToDelete(root, root, range, false)).toBe(root.lastChild);
  paragraph.prepend(document.createTextNode('before'));
  range.setStart(paragraph, 1);
  range.collapse(true);
  expect(codeBlockToDelete(root, root, range, false)).toBeNull();
  paragraph.replaceChildren(document.createElement('img'));
  range.setStart(paragraph, 0);
  range.collapse(true);
  expect(codeBlockToDelete(root, root, range, false)).toBeNull();
});

it('takes deletion from a focused block or its empty textarea and respects other form controls', () => {
  const root = documentWithBlocks();
  const block = root.firstChild;
  const field = block.querySelector('textarea');
  expect(codeBlockToDelete(root, block, null, true)).toBe(block);
  expect(codeBlockToDelete(root, field, null, true)).toBe(block);
  field.value = ' ';
  expect(codeBlockToDelete(root, field, null, true)).toBeNull();
  expect(codeBlockToDelete(root, block.querySelector('select'), null, false)).toBeNull();
  expect(codeBlockToDelete(root, documentWithBlocks().firstChild, null, false)).toBeNull();
});

function navigationDocument() {
  const root = documentWithBlocks();
  root.tabIndex = 0;
  document.body.replaceChildren(root);
  for (const el of root.querySelectorAll('*')) el.scrollIntoView = () => {};
  const [first, last] = root.querySelectorAll('textarea');
  first.value = 'one\ntwo';
  last.value = 'three\nfour';
  const p = root.querySelector('p');
  p.textContent = 'prose';
  return { root, first, last, p, selection: window.getSelection() };
}

afterEach(() => {
  vi.restoreAllMocks();
  delete document.caretPositionFromPoint;
  document.body.replaceChildren();
});

it('allows navigation between consecutive listings and back from the document edge', () => {
  const { root, first, last, p, selection } = navigationDocument();
  p.remove();
  first.focus();
  first.setSelectionRange(0, 0);
  expect(moveAcrossCodeBlock(root, first, 'ArrowLeft')).toBe(true);
  expect(document.activeElement).toBe(root);
  expect(selection.focusNode).toBe(root);
  expect(selection.focusOffset).toBe(0);
  expect(moveAcrossCodeBlock(root, root, 'ArrowRight')).toBe(true);
  expect(document.activeElement).toBe(first);
  first.setSelectionRange(first.value.length, first.value.length);
  expect(moveAcrossCodeBlock(root, first, 'ArrowRight')).toBe(true);
  expect(document.activeElement).toBe(last);
  expect(last.selectionStart).toBe(0);
  expect(moveAcrossCodeBlock(root, last, 'ArrowLeft')).toBe(true);
  expect(first.selectionStart).toBe(first.value.length);
  expect(moveAcrossCodeBlock(root, root.firstChild, 'ArrowRight')).toBe(true);
  expect(document.activeElement).toBe(last);
});

it('keeps native movement for text selections, interior lines, other controls, and ordinary paragraphs', () => {
  const { root, first, p, selection } = navigationDocument();
  for (const [start, end, key] of [[0, 2, 'ArrowLeft'], [1, 1, 'ArrowRight'], [1, 1, 'ArrowDown'], [5, 5, 'ArrowUp']]) {
    first.setSelectionRange(start, end);
    expect(moveAcrossCodeBlock(root, first, key)).toBe(false);
  }
  expect(moveAcrossCodeBlock(root, root.querySelector('select'), 'ArrowDown')).toBe(false);
  expect(moveAcrossCodeBlock(root, p, 'ArrowRight')).toBe(false);
  selection.selectAllChildren(p);
  expect(moveAcrossCodeBlock(root, root, 'ArrowDown')).toBe(false);
  root.querySelectorAll('.texure-codeblock').forEach((block) => block.remove());
  selection.collapse(p.firstChild, 3);
  // JSDOM has no Range geometry API. An ordinary paragraph must not need layout to navigate.
  expect(moveAcrossCodeBlock(root, root, 'ArrowDown')).toBe(false);
  expect(moveAcrossCodeBlock(root, root, 'ArrowLeft')).toBe(false);
});

it('keeps the visual column when moving out of a textarea without the value-range geometry API', () => {
  const { root, first, p, selection } = navigationDocument();
  const text = p.firstChild;
  const row = new DOMRect(0, 40, 100, 20);
  vi.spyOn(document, 'createRange').mockImplementation(() => Object.assign(new Range(), { getClientRects: () => [row] }));
  first.getBoundingClientRect = () => new DOMRect(0, 0, 100, 40);
  first.rows = 2;
  first.setSelectionRange(6, 6);
  document.caretPositionFromPoint = (x, y) => y > 40
    ? { offsetNode: text, offset: Math.round(x / 10) }
    : { offsetNode: first, offset: 4 + Math.min(3, Math.round(x / 10)), getClientRect: () => ({ x: 20 }) };
  expect(moveAcrossCodeBlock(root, first, 'ArrowDown')).toBe(true);
  expect(selection.focusNode).toBe(text);
  expect(selection.focusOffset).toBe(2);
  delete document.caretPositionFromPoint;
  expect(moveAcrossCodeBlock(root, first, 'ArrowDown')).toBe(true);
  expect(selection.focusNode).toBe(p);
  expect(selection.focusOffset).toBe(0);
});

it('measures the outer rendered row before entering by column, with an endpoint fallback', () => {
  const { root, last, p, selection } = navigationDocument();
  const top = new DOMRect(0, 0, 100, 20);
  const bottom = new DOMRect(0, 20, 100, 20);
  vi.spyOn(document, 'createRange').mockImplementation(() => Object.assign(new Range(), { getClientRects: () => [top, bottom] }));
  selection.collapse(p.firstChild, 2);
  const range = selection.getRangeAt(0);
  range.getBoundingClientRect = () => top;
  expect(moveAcrossCodeBlock(root, root, 'ArrowDown')).toBe(false);
  range.getBoundingClientRect = () => bottom;
  last.getBoundingClientRect = () => new DOMRect(0, 40, 100, 40);
  document.caretPositionFromPoint = () => ({ offsetNode: last, offset: 3 });
  expect(moveAcrossCodeBlock(root, root, 'ArrowDown')).toBe(true);
  expect(last.selectionStart).toBe(3);
  delete document.caretPositionFromPoint;
  root.focus();
  selection.collapse(p, p.childNodes.length);
  selection.getRangeAt(0).getBoundingClientRect = () => new DOMRect();
  expect(moveAcrossCodeBlock(root, root, 'ArrowDown')).toBe(true);
  expect(last.selectionStart).toBe(0);
});
