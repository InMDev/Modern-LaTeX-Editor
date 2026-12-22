export const shortcutKeys = {
  undo: 'Z', redo: 'Shift+Z', bold: 'B', italic: 'I', underline: 'U', inlineCode: 'E',
};

const commandsByKey = new Map(Object.entries(shortcutKeys).map(([command, keys]) => [keys, command]));
export const usesCommandKey = () => /Mac|iPhone|iPad|iPod/.test(navigator.platform);

export function visualShortcut(event) {
  if (event.defaultPrevented || event.isComposing || event.keyCode === 229 ||
      event.altKey || event.metaKey === event.ctrlKey) return null;
  const key = event.key.toUpperCase();
  if (event.ctrlKey && !event.shiftKey && key === 'Y') return 'redo';
  const command = commandsByKey.get(event.shiftKey ? `Shift+${key}` : key);
  // Keep existing history and inline-code bindings. Control+B on macOS moves the caret.
  if (command === 'bold' || command === 'italic' || command === 'underline') {
    if (!(usesCommandKey() ? event.metaKey : event.ctrlKey)) return null;
  }
  return command ?? null;
}
