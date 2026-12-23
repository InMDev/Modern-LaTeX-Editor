import { useEffect, useRef } from 'react';
import { visualShortcut } from '../../lib/visualShortcuts';

// Undo and redo for the open file when the focus is on a button, the file list or nothing at all. Text fields and dialogs
// keep their own.
export function useHistoryKeys(onHistory) {
  const latest = useRef(onHistory);
  latest.current = onHistory;
  useEffect(() => {
    const onKeyDown = event => {
      const command = visualShortcut(event);
      if (command !== 'undo' && command !== 'redo') return;
      if (event.target.closest?.('input, textarea, select, dialog, [contenteditable="true"]') || document.querySelector('dialog[open]')) return;
      event.preventDefault();
      latest.current(command);
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, []);
}
