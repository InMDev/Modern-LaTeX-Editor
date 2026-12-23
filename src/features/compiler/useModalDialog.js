import { useLayoutEffect, useRef } from 'react';

export function useModalDialog() {
  const ref = useRef(null);
  useLayoutEffect(() => {
    const dialog = ref.current;
    const opener = document.activeElement;
    const page = window.getSelection();
    const range = opener?.isContentEditable && page.rangeCount ? page.getRangeAt(0).cloneRange() : null;
    dialog.showModal();
    return () => {
      // Closing moves the caret of the opener to its start in Chromium, so put the selection back.
      const { selectionStart, selectionEnd, selectionDirection } = opener ?? {};
      const current = page.rangeCount ? page.getRangeAt(0).cloneRange() : null;
      dialog.close();
      if (!(opener instanceof HTMLElement) || !opener.isConnected) return;
      opener.focus();
      if (Number.isInteger(selectionStart)) opener.setSelectionRange(selectionStart, selectionEnd, selectionDirection);
      // The dialog may have moved the caret itself, for example behind something it inserted.
      const kept = [current, range].find(item => range && item && opener.contains(item.commonAncestorContainer));
      if (kept) {
        page.removeAllRanges();
        page.addRange(kept);
      }
    };
  }, []);
  return ref;
}
