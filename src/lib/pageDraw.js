import { sanitizeEditorHtml } from './sanitize';

const markup = nodes => nodes.map(node => node.outerHTML ?? node.data).join('');
const names = element => Array.from(element.attributes, ({ name }) => name).join(' ');

function render(source) {
  const template = document.createElement('template');
  template.innerHTML = sanitizeEditorHtml(source);
  return Array.from(template.content.childNodes);
}

// Gives `element` the look of `fresh` when only values and content differ. A new element among its siblings makes the
// browser compute the style of the whole page again, and new content does not.
function refill(element, fresh) {
  if (element.nodeName !== fresh.nodeName || !element.attributes || names(element) !== names(fresh)) return false;
  for (const { name, value } of fresh.attributes) if (element.getAttribute(name) !== value) element.setAttribute(name, value);
  element.replaceChildren(...fresh.childNodes);
  return true;
}

// Shows `sources`, the HTML of each block of the document, in `root`. A block is left alone when its HTML is the same as in
// the last drawing and nothing has changed it on the page since, so the result is always that of a full redraw.
// `finish` completes the page, such as the numbers of its footnotes. Returns the drawing to pass in next time.
export function drawPage(root, sources, last, finish = () => {}) {
  const old = last?.root === root ? last.blocks : [];
  const most = Math.min(old.length, sources.length);
  let start = 0;
  while (start < most && old[start].source === sources[start]) start++;
  let end = 0;
  while (end < most - start && old[old.length - 1 - end].source === sources[sources.length - 1 - end]) end++;

  const drawn = [];
  const blocks = sources.map((source, i) => {
    const before = i < start || old.length === sources.length ? old[i] :
      i >= sources.length - end ? old[i - sources.length + old.length] : null;
    const onPage = before?.nodes.every(node => node.parentNode === root);
    if (onPage && before.source === source && markup(before.nodes) === before.html) return before;
    const block = { source, nodes: render(source) };
    if (onPage && before.nodes.length === 1 && block.nodes.length === 1 && refill(before.nodes[0], block.nodes[0])) block.nodes = before.nodes;
    drawn.push(block);
    return block;
  });

  const nodes = blocks.flatMap(block => block.nodes);
  const wanted = new Set(nodes);
  const stale = Array.from(root.childNodes).filter(node => !wanted.has(node));
  stale.forEach(node => node.remove());
  let place = root.firstChild;
  for (const node of nodes) {
    if (node === place) place = place.nextSibling;
    else root.insertBefore(node, place);
  }
  finish(root);
  for (const block of drawn) block.html = markup(block.nodes);
  return { root, blocks, changed: drawn.length > 0 || stale.length > 0 };
}
