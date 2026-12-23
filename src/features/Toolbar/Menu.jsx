import React, { useEffect, useId, useLayoutEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { Check, ChevronDown } from 'lucide-react';

const edge = 8;
const modifiers = ['Shift', 'Control', 'Alt', 'Meta'];

function place(menu, button) {
  const anchor = button.getBoundingClientRect();
  menu.style.minWidth = Math.max(176, Math.round(anchor.width)) + 'px';
  menu.style.left = Math.max(edge, Math.min(anchor.left, window.innerWidth - menu.offsetWidth - edge)) + 'px';
  const height = menu.scrollHeight + menu.offsetHeight - menu.clientHeight;
  let top = anchor.bottom + 6;
  // A short window has no useful room below the button, so the menu may cover it.
  if (height > window.innerHeight - top - edge && window.innerHeight - top < 240) {
    top = Math.max(edge, window.innerHeight - height - edge);
  }
  menu.style.top = top + 'px';
  menu.style.maxHeight = window.innerHeight - top - edge + 'px';
}

// Items: { key, label, hint, icon: element, checked: bool for a choice, current: marks a command as the present state,
// disabled } or { key, separator: true }.
export default function Menu({ label, ariaLabel, items, onChoose, disabled, title, describedBy, className, children, buttonRef: outerRef }) {
  const [open, setOpen] = useState(false); // false | 'mouse' | 'first' | 'last'
  const rootRef = useRef(null);
  const menuRef = useRef(null);
  const ownRef = useRef(null);
  const buttonRef = outerRef ?? ownRef;
  const returnTo = useRef(null);
  const id = useId();
  const marked = items.some((it) => it.checked !== undefined || it.current);
  const pictured = items.some((it) => it.icon);

  const show = (how) => {
    const active = document.activeElement;
    returnTo.current = active && active !== document.body ? active : buttonRef.current;
    setOpen(how);
  };
  const close = () => {
    if (menuRef.current?.contains(document.activeElement)) returnTo.current?.focus({ preventScroll: true });
    setOpen(false);
  };

  useEffect(() => { if (disabled) setOpen(false); }, [disabled]);

  useLayoutEffect(() => {
    if (!open) return;
    const menu = menuRef.current;
    const update = (e) => { if (e?.target !== menu) place(menu, buttonRef.current); };
    update();
    // A mouse user keeps the caret and selection of the page.
    if (open !== 'mouse') {
      const all = menu.querySelectorAll('[role^="menuitem"]');
      (open === 'last' ? all[all.length - 1] : menu.querySelector('[aria-checked="true"], [aria-current]') ?? all[0])?.focus();
    }
    window.addEventListener('resize', update);
    document.addEventListener('scroll', update, true);
    return () => {
      window.removeEventListener('resize', update);
      document.removeEventListener('scroll', update, true);
    };
  }, [open]);

  useEffect(() => {
    if (!open) return;
    const onPointerDown = (e) => {
      if (!rootRef.current.contains(e.target) && !menuRef.current.contains(e.target)) setOpen(false);
    };
    // On the document, because focus stays on the page while a menu opened by mouse is showing.
    const onKeyDown = (e) => {
      const all = [...menuRef.current.querySelectorAll('[role^="menuitem"]')];
      const at = all.indexOf(document.activeElement);
      const next = { ArrowDown: at + 1, ArrowUp: at < 0 ? -1 : at - 1, Home: 0, End: -1 }[e.key];
      if (next !== undefined) {
        e.preventDefault();
        e.stopPropagation();
        all.at(next % all.length).focus();
      } else if (e.key === 'Escape') {
        e.preventDefault();
        e.stopPropagation();
        close();
      } else if (e.key === 'Tab') {
        if (at >= 0) buttonRef.current.focus();
        setOpen(false);
      } else if (at < 0 && !modifiers.includes(e.key) && !rootRef.current.contains(e.target)) setOpen(false);
    };
    document.addEventListener('pointerdown', onPointerDown, true);
    document.addEventListener('keydown', onKeyDown, true);
    return () => {
      document.removeEventListener('pointerdown', onPointerDown, true);
      document.removeEventListener('keydown', onKeyDown, true);
    };
  }, [open]);

  return (
    <div ref={rootRef} className="relative">
      <button
        ref={buttonRef}
        type="button"
        disabled={disabled}
        onMouseDown={(e) => e.preventDefault()}
        onClick={(e) => (open ? close() : show(e.detail ? 'mouse' : 'first'))}
        onKeyDown={(e) => {
          if (open || (e.key !== 'ArrowDown' && e.key !== 'ArrowUp')) return;
          e.preventDefault();
          show(e.key === 'ArrowUp' ? 'last' : 'first');
        }}
        title={title}
        aria-label={ariaLabel || label}
        aria-expanded={Boolean(open)}
        aria-haspopup="menu"
        aria-controls={open ? id : undefined}
        aria-describedby={describedBy}
        className={className ?? 'flex items-center gap-1 rounded px-2 py-1 text-xs font-medium text-slate-700 hover:bg-slate-100 transition-colors'}
      >
        {children ?? <>{label} <ChevronDown size={14} /></>}
      </button>
      {open &&
        createPortal(
          <div
            ref={menuRef}
            id={id}
            role="menu"
            aria-label={ariaLabel || label}
            style={{ position: 'fixed' }}
            className="z-[100] max-w-[calc(100vw-16px)] overflow-y-auto overscroll-contain rounded-md border border-slate-200 bg-white py-1 shadow-lg"
          >
            {items.map((it) => it.separator ? <div key={it.key} role="separator" className="my-1 h-px bg-slate-200" /> : (
              <button
                key={it.key}
                type="button"
                tabIndex={-1}
                onMouseDown={(e) => e.preventDefault()}
                onClick={() => {
                  if (it.disabled) return;
                  close();
                  onChoose?.(it);
                }}
                role={it.checked === undefined ? 'menuitem' : 'menuitemradio'}
                aria-checked={it.checked}
                aria-current={it.current ? 'true' : undefined}
                aria-disabled={it.disabled || undefined}
                className="flex w-full items-center gap-2.5 px-3 py-2 text-left text-xs text-slate-700 hover:bg-slate-100 focus-visible:bg-blue-50 focus-visible:outline focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-blue-600 aria-disabled:cursor-default aria-disabled:opacity-50 aria-disabled:hover:bg-white"
              >
                {marked && <span className="w-3.5 shrink-0 text-blue-700">{(it.checked || it.current) && <Check size={14} strokeWidth={2.5} aria-hidden="true" />}</span>}
                {pictured && <span className="flex w-7 shrink-0 justify-center text-slate-600">{it.icon}</span>}
                <span className="min-w-0">
                  <span className="block font-medium">{it.label}</span>{' '}
                  {it.hint && <span className="block text-[11px] text-slate-600">{it.hint}</span>}
                </span>
              </button>
            ))}
          </div>,
          document.body
        )}
    </div>
  );
}
