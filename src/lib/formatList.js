const textBlock = 'p,h1,h2,h3,h4';
const elementAt = (node) => node.nodeType === 1 ? node : node.parentElement;

export function rangeSelectsBlockContent(range, node) {
  const contents = document.createRange();
  contents.selectNodeContents(node);
  if (range.compareBoundaryPoints(Range.END_TO_START, contents) >= 0 ||
      range.compareBoundaryPoints(Range.START_TO_END, contents) <= 0) return false;
  if (range.compareBoundaryPoints(Range.START_TO_START, contents) > 0) {
    contents.setStart(range.startContainer, range.startOffset);
  }
  if (range.compareBoundaryPoints(Range.END_TO_END, contents) < 0) {
    contents.setEnd(range.endContainer, range.endOffset);
  }
  // Element and descendant text boundaries at offset zero compare as
  // distinct DOM positions even when they select no actual content.
  const fragment = contents.cloneContents();
  return !!fragment.textContent || !!fragment.querySelector('br, img, input, hr');
}

// Native list commands can move the caret, put a list inside a heading, or
// attach the paragraph's styling to a wrapper that HTML parsing discards.
export function formatListSelection(root, command, value) {
  const sel = window.getSelection();
  if (!root || !sel?.rangeCount) return false;
  const range = sel.getRangeAt(0);
  if (!root.contains(range.commonAncestorContainer)) return false;
  const start = elementAt(range.startContainer);
  const end = elementAt(range.endContainer);
  if (start.closest('[contenteditable="false"]') || end.closest('[contenteditable="false"]')) return false;
  const firstItem = start.closest('li');
  const replacements = new Map();
  let from = [range.startContainer, range.startOffset];
  let to = [range.endContainer, range.endOffset];
  const backward = sel.anchorNode !== from[0] || sel.anchorOffset !== from[1];
  function retag(block, tag) {
    const next = document.createElement(tag);
    next.style.cssText = block.style.cssText;
    next.append(...block.childNodes);
    block.replaceWith(next);
    replacements.set(block, next);
    return next;
  }
  if (command === 'formatBlock') {
    if (!firstItem || !firstItem.contains(end)) return false;
    const tag = String(value).toLowerCase();
    if (!['p', 'h1', 'h2', 'h3', 'h4'].includes(tag)) return false;
    const existing = start.closest(textBlock);
    if (existing && firstItem.contains(existing) && existing.contains(end)) retag(existing, tag);
    else {
      if (firstItem.querySelector('p,h1,h2,h3,h4,ul,ol,div,pre,blockquote')) return false;
      const block = document.createElement(tag);
      block.append(...firstItem.childNodes);
      firstItem.append(block);
      replacements.set(firstItem, block);
    }
  } else {
    const tag = command === 'insertOrderedList' ? 'ol' : 'ul';
    const first = firstItem || start.closest(textBlock);
    const last = end.closest('li') || end.closest(textBlock);
    if (!first || !last || first.parentElement !== last.parentElement) return false;
    const siblings = Array.from(first.parentElement.children);
    const blocks = siblings.slice(siblings.indexOf(first), siblings.indexOf(last) + 1);
    if (first !== last) {
      if (!rangeSelectsBlockContent(range, first)) blocks.shift();
      if (!rangeSelectsBlockContent(range, last)) blocks.pop();
    }
    if (!blocks.length) return false;
    // Keep subsequent toolbar clicks on the selected content after the DOM changes.
    if (blocks[0] !== first) from = [blocks[0], 0];
    if (blocks.at(-1) !== last) to = [blocks.at(-1), Infinity];
    if (firstItem) {
      const list = firstItem.parentElement;
      if (!list.matches('ul,ol') || !blocks.every(item => item.matches('li'))) return false;
      const lastSelected = blocks.at(-1);
      // Keep unselected siblings in their original list type on either side of the edit.
      if (list.firstElementChild !== blocks[0]) {
        const before = list.cloneNode(false);
        list.before(before);
        while (list.firstChild !== blocks[0]) before.append(list.firstChild);
      }
      if (list.lastElementChild !== lastSelected) {
        const after = list.cloneNode(false);
        list.after(after);
        while (lastSelected.nextSibling) after.append(lastSelected.nextSibling);
      }
      if (list.localName !== tag) retag(list, tag);
      else {
        for (const item of blocks) {
          const onlyChild = item.childNodes.length === 1 ? item.firstElementChild : null;
          const hasBlocks = item.querySelector('p,h1,h2,h3,h4,ul,ol,div,pre,blockquote,table');
          const paragraph = onlyChild?.matches(textBlock) ? onlyChild : retag(item, hasBlocks ? 'div' : 'p');
          if (paragraph.parentElement === item) {
            paragraph.style.cssText += item.style.cssText;
            replacements.set(item, paragraph);
          }
          list.before(paragraph);
        }
        list.remove();
      }
    } else {
      if (!blocks.every(block => block.matches(textBlock))) return false;
      const list = document.createElement(tag);
      blocks[0].before(list);
      for (const block of blocks) {
        if (block.localName === 'p') list.append(retag(block, 'li'));
        else {
          const item = document.createElement('li');
          item.append(block);
          list.append(item);
        }
      }
    }
  }
  function restorePoint([original, offset]) {
    const node = replacements.get(original) || original;
    const length = node.nodeType === Node.TEXT_NODE ? node.length : node.childNodes.length;
    return [node, Math.min(offset, length)];
  }
  const anchor = restorePoint(backward ? to : from);
  const focus = restorePoint(backward ? from : to);
  sel.setBaseAndExtent(...anchor, ...focus);
  return true;
}
