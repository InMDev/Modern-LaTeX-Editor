import React, { useEffect, useLayoutEffect, useRef } from 'react';
import { linkText } from './SourceNavigator';

export default function SourceLinkMenu({ menu, onClose, navigate, source }) {
  const root = useRef(null);
  useLayoutEffect(() => { root.current.querySelector('button').focus(); }, [menu]);
  useEffect(() => {
    const dismiss = event => { if (!root.current?.contains(event.target)) onClose(); };
    document.addEventListener('pointerdown', dismiss);
    return () => document.removeEventListener('pointerdown', dismiss);
  }, [onClose]);
  return (
    <div ref={root} role="menu" aria-label="Jump to related source"
      className="fixed z-50 w-64 max-w-[95vw] overflow-auto rounded border bg-white p-1 text-sm text-slate-800 shadow-lg"
      style={{ left: Math.max(0, Math.min(menu.x, window.innerWidth - 260)),
        top: Math.max(0, Math.min(menu.y, window.innerHeight - Math.min(240, menu.targets.length * 38 + 12))),
        maxHeight: 'min(240px, 95vh)' }}
      onBlur={event => { if (!root.current.contains(event.relatedTarget)) onClose(); }}
      onKeyDown={event => {
        if (event.key === 'Escape') { event.preventDefault(); onClose(true); }
        if (!['ArrowUp', 'ArrowDown', 'Home', 'End'].includes(event.key)) return;
        event.preventDefault();
        const items = [...root.current.querySelectorAll('button')];
        const index = items.indexOf(document.activeElement);
        const next = event.key === 'Home' ? 0 : event.key === 'End' ? items.length - 1 :
          (index + (event.key === 'ArrowDown' ? 1 : -1) + items.length) % items.length;
        items[next].focus();
      }}>
      {menu.targets.map(link => <button key={link.keyStart} type="button" role="menuitem"
        className="block w-full break-all rounded px-2 py-1.5 text-left hover:bg-blue-50 focus:bg-blue-50"
        onClick={() => {
          onClose();
          navigate({ start: link.keyStart, end: link.keyEnd });
        }}>
        {linkText(link)} <span className="text-xs text-slate-600">line {source.slice(0, link.start).split(/\r\n?|\n/).length}</span>
      </button>)}
    </div>
  );
}
