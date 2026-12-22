const editorMarker = /^[\u200b\ufeff]*$/;

export function codeBlockToDelete(root, target, range, backward) {
  if (target !== root) {
    const block = target.closest('.texure-codeblock');
    return block && root.contains(block) &&
      (target === block || (target.tagName === 'TEXTAREA' && !target.value)) ? block : null;
  }
  if (!range || !root.contains(range.commonAncestorContainer)) return null;
  if (!range.collapsed) {
    const node = range.startContainer;
    const offset = range.startOffset;
    const selected = node.childNodes[offset];
    return node === range.endContainer && range.endOffset === offset + 1 &&
      selected?.matches?.('.texure-codeblock') ? selected : null;
  }
  const neighbor = adjacentNode(root, range, backward);
  return neighbor?.matches?.('.texure-codeblock') ? neighbor : null;
}

function adjacentNode(root, range, backward) {
  let node = range.startContainer;
  const offset = range.startOffset;
  if ((node.nodeType === Node.ELEMENT_NODE ? node : node.parentElement).closest('[contenteditable="false"]')) return null;
  if (node.nodeType === Node.TEXT_NODE && !editorMarker.test(backward ? node.data.slice(0, offset) : node.data.slice(offset))) return null;

  const direction = backward ? 'previousSibling' : 'nextSibling';
  let neighbor = node.childNodes[backward ? offset - 1 : offset];
  while (true) {
    // A lone <br> gives an empty paragraph its caret. It has no text to delete.
    while (neighbor && ((neighbor.nodeType === Node.TEXT_NODE && editorMarker.test(neighbor.data)) ||
      (neighbor.nodeName === 'BR' && neighbor.parentNode.childNodes.length === 1))) {
      neighbor = neighbor[direction];
    }
    if (neighbor || node === root) return neighbor;
    neighbor = node[direction];
    node = node.parentNode;
  }
}

function edgeLineRect(contents, first) {
  const rects = contents.getClientRects();
  return rects[first ? 0 : rects.length - 1];
}

function codeHit(field, bounds, x, lastLine) {
  const halfLine = bounds.height / field.rows / 2;
  const y = lastLine ? bounds.bottom - halfLine : bounds.top + halfLine;
  const hit = document.caretPositionFromPoint?.(x, y);
  return hit?.offsetNode === field ? hit : null;
}

function codeCaretX(field, lastLine) {
  const at = field.selectionStart;
  const bounds = field.getBoundingClientRect();
  if (!at || field.value[at - 1] === '\n') return bounds.left;
  const rect = field.createValueRange?.(at, at).getBoundingClientRect();
  if (rect?.height) return rect.x;
  // Older engines expose textarea offsets by hit testing but cannot measure a value range.
  let left = Math.ceil(bounds.left);
  let right = Math.floor(bounds.right - 1);
  while (left <= right) {
    const x = Math.floor((left + right) / 2);
    const hit = codeHit(field, bounds, x, lastLine);
    if (!hit) break;
    if (hit.offset === at) return hit.getClientRect?.()?.x ?? x;
    if (hit.offset < at) left = x + 1;
    else right = x - 1;
  }
  return null;
}

function enterCode(field, backward, x) {
  let offset = backward ? field.value.length : 0;
  field.focus({ preventScroll: true });
  field.scrollIntoView({ block: 'nearest', inline: 'nearest' });
  if (x != null) {
    const bounds = field.getBoundingClientRect();
    const hit = codeHit(field, bounds, Math.max(bounds.left + 1, Math.min(bounds.right - 1, x)), backward);
    if (hit) offset = hit.offset;
  }
  field.setSelectionRange(offset, offset);
}

export function moveAcrossCodeBlock(root, target, key) {
  const backward = key === 'ArrowLeft' || key === 'ArrowUp';
  const vertical = key === 'ArrowDown' || key === 'ArrowUp';
  const selection = window.getSelection();
  if (target === root) {
    if (!selection.rangeCount || !selection.isCollapsed) return false;
    const range = selection.getRangeAt(0);
    if (!root.contains(range.startContainer)) return false;
    let neighbor = adjacentNode(root, range, backward);
    let prose = null;
    if (vertical && !neighbor?.matches?.('.texure-codeblock')) {
      const node = range.startContainer;
      prose = (node.nodeType === Node.ELEMENT_NODE ? node : node.parentElement).closest('p,h1,h2,h3,h4,li,blockquote,div');
      if (prose === root || !prose || prose.closest('[contenteditable="false"]')) return false;
      const edge = document.createRange();
      edge.selectNodeContents(prose);
      edge.collapse(backward);
      neighbor = adjacentNode(root, edge, backward);
    }
    if (!neighbor?.matches?.('.texure-codeblock')) return false;
    const field = neighbor.querySelector('textarea');
    if (!field) return false;
    let x = null;
    if (vertical) {
      let caret = range.getBoundingClientRect();
      if (!caret.height && range.startContainer.nodeType === Node.ELEMENT_NODE) {
        const next = range.startContainer.childNodes[range.startOffset];
        const child = next || range.startContainer.lastChild;
        if (child) {
          const probe = document.createRange();
          probe.selectNode(child);
          const rect = edgeLineRect(probe, !!next);
          if (rect) caret = { top: rect.top, bottom: rect.bottom, height: rect.height, x: next ? rect.left : rect.right };
        }
      }
      if (prose) {
        const contents = document.createRange();
        contents.selectNodeContents(prose);
        const row = edgeLineRect(contents, backward);
        if (!row || !caret.height || caret.top >= row.bottom || caret.bottom <= row.top) return false;
      }
      if (caret.height) x = caret.x;
    }
    enterCode(field, backward, x);
    return true;
  }

  const block = target.closest('.texure-codeblock');
  if (!block) return false;
  let x = null;
  if (target !== block) {
    if (target.tagName !== 'TEXTAREA' || target.selectionStart !== target.selectionEnd) return false;
    const at = target.selectionStart;
    const remaining = backward ? target.value.slice(0, at) : target.value.slice(at);
    if (vertical ? remaining.includes('\n') : remaining.length > 0) return false;
    if (vertical) x = codeCaretX(target, !backward);
  }

  const range = document.createRange();
  range.selectNode(block);
  range.collapse(backward);
  const neighbor = adjacentNode(root, range, backward);
  const field = neighbor?.matches?.('.texure-codeblock') && neighbor.querySelector('textarea');
  if (field) {
    enterCode(field, backward, x);
  } else {
    if (neighbor && !neighbor.matches?.('[contenteditable="false"],input,select,img')) {
      const element = neighbor.nodeType === Node.ELEMENT_NODE ? neighbor : neighbor.parentElement;
      if (element !== root) element.scrollIntoView({ block: 'nearest', inline: 'nearest' });
      range.selectNodeContents(neighbor);
      const row = vertical && edgeLineRect(range, !backward);
      range.collapse(!backward);
      if (row && x != null) {
        const y = (row.top + row.bottom) / 2;
        const hit = document.caretPositionFromPoint?.(x, y);
        if (hit && neighbor.contains(hit.offsetNode) && !hit.offsetNode.parentElement?.closest('[contenteditable="false"]')) {
          range.setStart(hit.offsetNode, hit.offset);
        }
        range.collapse(true);
      }
    }
    root.focus({ preventScroll: true });
    selection.removeAllRanges();
    selection.addRange(range);
  }
  return true;
}
