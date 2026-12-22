const block = 'p,li,h1,h2,h3,h4,blockquote,div,td,th';
const atomic = '[contenteditable="false"],pre,input,textarea,select,button,img,br,hr';
const inline = 'span,code,strong,b,em,i,u,a,s,sub,sup,font,small,mark';

function isMono(element) {
  if (element.localName === 'code') return true;
  return /monospace/i.test(element.style.fontFamily);
}

// Lift a selection boundary through an existing style, leaving everything to
// either side in its original formatting. Sibling widgets keep their DOM nodes.
function liftBoundary(marker, ownsStyle) {
  let outer;
  for (let el = marker.parentElement; el?.matches(inline); el = el.parentElement) {
    if (ownsStyle(el)) outer = el;
  }
  if (!outer) return;
  const stop = outer.parentNode;
  while (marker.parentNode !== stop) {
    const left = marker.parentNode;
    const right = left.cloneNode(false);
    while (marker.nextSibling) right.append(marker.nextSibling);
    left.after(marker);
    if (right.hasChildNodes()) marker.after(right);
    if (!left.hasChildNodes()) left.remove();
  }
}

function boundary(range, start, ownsStyle) {
  const point = range.cloneRange();
  point.collapse(start);
  const marker = document.createComment('');
  point.insertNode(marker);
  // insertNode splits a text node even when the boundary is already at its end.
  for (const node of [marker.previousSibling, marker.nextSibling]) {
    if (node?.nodeType === Node.TEXT_NODE && !node.length) node.remove();
  }
  liftBoundary(marker, ownsStyle);
  return marker;
}

export function formatInlineSelection(root, selection, property, value) {
  const range = selection.getRangeAt(0);
  if (range.collapsed || !root.contains(range.commonAncestorContainer)) return false;
  const common = range.commonAncestorContainer;
  const scope = common.nodeType === Node.TEXT_NODE ? common.parentElement : common;
  if (scope.closest(atomic)) return false;
  const groups = [];
  let group;
  let allMono = true;
  const walker = document.createTreeWalker(scope, NodeFilter.SHOW_TEXT | NodeFilter.SHOW_ELEMENT, {
    acceptNode(node) {
      if (!range.intersectsNode(node)) return NodeFilter.FILTER_REJECT;
      if (node.nodeType === Node.TEXT_NODE) return NodeFilter.FILTER_ACCEPT;
      if (node.matches(atomic)) {
        group = null;
        return NodeFilter.FILTER_REJECT;
      }
      return NodeFilter.FILTER_SKIP;
    },
  });
  while (walker.nextNode()) {
    const node = walker.currentNode;
    const start = node === range.startContainer ? range.startOffset : 0;
    const end = node === range.endContainer ? range.endOffset : node.length;
    if (end <= start) continue;
    const parent = node.parentElement.closest(block);
    if (!group || group.parent !== parent) {
      const part = document.createRange();
      part.setStart(node, start);
      group = { parent, range: part };
      groups.push(group);
    }
    group.range.setEnd(node, end);
    const family = node.parentElement.closest('code, [style*="font-family"]');
    if (!family || !isMono(family)) allMono = false;
  }
  if (!groups.length) return false;
  const code = property === 'inlineCode';
  const css = code ? 'fontFamily' : property;
  const ownsStyle = (el) => !!el.style[css] || (css === 'fontFamily' && el.localName === 'code');
  const backward = selection.anchorNode !== range.startContainer || selection.anchorOffset !== range.startOffset;
  let first, last;
  for (const { range: part } of groups) {
    const end = boundary(part, false, ownsStyle);
    const start = boundary(part, true, ownsStyle);
    part.setStartAfter(start);
    part.setEndBefore(end);
    const content = part.extractContents();
    for (const el of content.querySelectorAll(inline)) {
      if (!ownsStyle(el)) continue;
      if (el.style[css]) el.style[css] = '';
      if (!el.style.cssText) el.removeAttribute('style');
      if (el.localName === 'code' && css === 'fontFamily') {
        // Keep any other explicitly applied style while removing the code mark.
        const keep = document.createElement('span');
        keep.style.cssText = el.style.cssText;
        keep.append(...el.childNodes);
        if (keep.style.cssText) el.replaceWith(keep);
        else el.replaceWith(...keep.childNodes);
      } else if (el.localName === 'span' && !el.attributes.length) el.replaceWith(...el.childNodes);
    }
    const text = document.createTreeWalker(content, NodeFilter.SHOW_TEXT);
    while (text.nextNode()) {
      first ??= text.currentNode;
      last = text.currentNode;
    }
    if (code && allMono) part.insertNode(content);
    else {
      const wrapper = document.createElement(code ? 'code' : 'span');
      if (code) wrapper.className = 'texure-inline-code';
      else wrapper.style[css] = value;
      wrapper.append(content);
      part.insertNode(wrapper);
    }
    for (const marker of [start, end]) {
      let node = marker;
      do {
        const parent = node.parentElement;
        node.remove();
        node = parent;
      } while (node?.matches(inline) && !node.hasChildNodes());
    }
  }
  root.focus();
  if (backward) selection.setBaseAndExtent(last, last.length, first, 0);
  else selection.setBaseAndExtent(first, 0, last, last.length);
  return true;
}
