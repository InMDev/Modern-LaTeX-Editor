export const slashCommands = ['Equation', 'Code block', 'Page break'];

export function matchSlashCommands(query) {
  return slashCommands.filter(name => name.toLowerCase().startsWith(query.toLowerCase()));
}

// Return the typed prefix as a DOM range so accepting a command replaces only that prefix.
export function slashCommandRange(root, selection) {
  if (!root || !selection?.isCollapsed || !selection.rangeCount) return null;
  const caret = selection.getRangeAt(0);
  const node = caret.endContainer;
  const el = node.nodeType === 1 ? node : node.parentElement;
  if (!root.contains(el) || el.closest('a,code,pre,input,textarea,select,[contenteditable="false"]')) return null;
  const block = el.closest('p,li,div');
  if (!block || !root.contains(block)) return null;
  const prefix = caret.cloneRange();
  prefix.setStart(block, 0);
  const text = prefix.toString();
  if (!/^\/[a-z ]*$/i.test(text)) return null;
  if (prefix.cloneContents().querySelector('br,img,code,pre,a,p,div,li,[contenteditable="false"]')) return null;
  return { prefix, query: text.slice(1), block };
}
