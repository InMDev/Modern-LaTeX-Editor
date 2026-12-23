const textBlock = 'p,h1,h2,h3,h4';
const blockElement = `${textBlock},div,ul,ol,li,blockquote,pre,table`;
const listItem = 'ul > li, ol > li';
const elementAt = (node) => node.nodeType === 1 ? node : node.parentElement;
const isBlock = (node) => node.nodeType === 1 && node.matches(blockElement);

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

// Whether the range takes in something of this child. A caret beside a child counts, too.
function selects(range, child) {
  if (range.collapsed) {
    const { startContainer: node, startOffset } = range;
    return child.contains(node) || [startOffset, startOffset - 1].some(at => at >= 0 && node.childNodes[at] === child);
  }
  if (!range.intersectsNode(child)) return false;
  if (child.nodeType === Node.TEXT_NODE && !child.data.trim()) return false;
  return (child.nodeType === 1 && child.matches('br,img,input,hr')) || rangeSelectsBlockContent(range, child);
}

// The blocks with selected text of their own, or the one with the caret, each with the children that hold it.
// A list item counts for the text above a nested list, and a quote or division for text outside any paragraph.
function selectedBlocks(root, range) {
  const blocks = `${textBlock},li,blockquote,div`;
  const found = range.collapsed ? [elementAt(range.startContainer).closest(blocks)] : root.querySelectorAll(blocks);
  const selected = new Map();
  for (const block of found) {
    if (!block || block === root || !root.contains(block) || block.closest('[contenteditable="false"],.texure-codeblock,pre')) continue;
    const children = Array.from(block.childNodes).filter(child => !isBlock(child) && selects(range, child));
    if (children.length || range.collapsed) selected.set(block, children);
  }
  return selected;
}

const codeCommand = /^\\(?:verb|lstinline|mintinline)(?![A-Za-z])/;

// The browser's own block commands move, repeat or drop text beside the widgets of the page, so these never use them.
// Null means refused: LaTeX cannot read \verb in the argument of a heading.
export function formatBlocks(root, command, value) {
  const sel = window.getSelection();
  if (!root || !sel?.rangeCount) return false;
  const range = sel.getRangeAt(0);
  if (!root.contains(range.commonAncestorContainer)) return false;
  const selected = selectedBlocks(root, range);
  if (!selected.size) return false;
  if (command === 'align') {
    // Ordinary LaTeX list items are justified. Record the explicit choice, also where the page looks the same.
    for (const block of selected.keys()) block.style.textAlign = value;
    return true;
  }
  const replacements = new Map();
  const from = [range.startContainer, range.startOffset];
  const to = [range.endContainer, range.endOffset];
  const backward = sel.anchorNode !== from[0] || sel.anchorOffset !== from[1];
  function retag(block, tag) {
    const next = document.createElement(tag);
    next.style.cssText = block.style.cssText;
    // A heading starts its own first line.
    if (/^h[1-4]$/.test(tag)) next.style.removeProperty('text-indent');
    next.append(...block.childNodes);
    block.replaceWith(next);
    replacements.set(block, next);
    return next;
  }
  // Gives the selected text directly inside a list item, a quote or a division a block of its own.
  function wrapText(block, tag) {
    const runs = [[]];
    for (const child of block.childNodes) {
      if (isBlock(child)) runs.push([]);
      else runs.at(-1).push(child);
    }
    const children = selected.get(block);
    return runs.filter(run => runs.length === 1 || run.some(child => children.includes(child))).map(run => {
      const next = document.createElement(tag);
      if (run.length) run[0].before(next);
      else block.append(next);
      next.append(...run);
      replacements.set(block, next);
      return next;
    });
  }
  if (command === 'formatBlock') {
    const hasCode = (node) => node.nodeType === 1 && !isBlock(node) &&
      [node, ...node.querySelectorAll('textarea')].some(field => codeCommand.test(field.value));
    if (/^h[1-4]$/.test(value) && Array.from(selected.keys()).some(block => Array.from(block.childNodes).some(hasCode))) return null;
    for (const block of selected.keys()) {
      const plain = block.matches(textBlock) || (block.matches('div') && !block.className && !Array.from(block.children).some(isBlock));
      if (!plain) wrapText(block, value);
      else if (block.localName !== value) retag(block, value);
    }
  } else formatList(command === 'insertOrderedList' ? 'ol' : 'ul');

  function formatList(tag) {
    const found = new Set(Array.from(selected.keys(), block => block.closest(listItem) ?? block));
    // Formatting an item takes the lists inside it along.
    const items = Array.from(found).filter(item => !found.has(item.parentElement.closest(listItem)))
      .flatMap(item => item.matches(`${listItem},${textBlock}`) ? item : wrapText(item, 'p'));
    // A code block or any other widget between two paragraphs stays where it is, between two lists.
    const groups = [];
    for (const item of items) {
      if (item.previousElementSibling && item.previousElementSibling === groups.at(-1)?.at(-1)) groups.at(-1).push(item);
      else groups.push([item]);
    }
    const remove = items.every(item => item.matches(listItem) && item.parentElement.localName === tag);
    const lists = [];
    for (const group of groups) {
      if (group[0].matches(listItem)) {
        const list = group[0].parentElement;
        if (list.localName === tag && !remove) lists.push(list);
        else changeList(list, group);
      } else {
        const list = document.createElement(tag);
        group[0].before(list);
        for (const block of group) {
          if (block.localName === 'p') list.append(retag(block, 'li'));
          else {
            const item = document.createElement('li');
            item.append(block);
            list.append(item);
          }
        }
        lists.push(list);
      }
    }
    // Lists that the selection joins become one, so that the numbers go on.
    for (const [i, list] of lists.entries()) {
      const before = lists[i - 1];
      if (!before || before === list || list.previousElementSibling !== before) continue;
      before.append(...list.childNodes);
      list.remove();
      lists[i] = before;
    }

    function changeList(list, group) {
      const last = group.at(-1);
      // Keep unselected siblings in their original list type on either side of the edit.
      if (list.firstElementChild !== group[0]) {
        const before = list.cloneNode(false);
        list.before(before);
        while (list.firstChild !== group[0]) before.append(list.firstChild);
      }
      if (list.lastElementChild !== last) {
        const after = list.cloneNode(false);
        list.after(after);
        while (last.nextSibling) after.append(last.nextSibling);
      }
      if (list.localName !== tag) {
        lists.push(retag(list, tag));
        return;
      }
      for (const item of group) {
        const onlyChild = item.childNodes.length === 1 ? item.firstElementChild : null;
        const hasBlocks = item.querySelector(blockElement);
        const paragraph = onlyChild?.matches(textBlock) ? onlyChild : retag(item, hasBlocks ? 'div' : 'p');
        if (paragraph.parentElement === item) {
          paragraph.style.cssText += item.style.cssText;
          replacements.set(item, paragraph);
        }
        list.before(paragraph);
      }
      list.remove();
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
