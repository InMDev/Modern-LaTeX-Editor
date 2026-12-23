import React, { useEffect, useId, useLayoutEffect, useRef, useState } from 'react';
import { ChevronDown, ChevronUp, X } from 'lucide-react';
import { visualShortcut } from '../../lib/visualShortcuts';
import { useModalDialog } from '../compiler/useModalDialog';
import { sides } from './pageLayout';

const customMarginsKey = 'texure.layout.customMargins';
export const minText = 1; // Inches of text that the margins must leave.
export const maxIndent = 8;
export const maxSpacing = 500;

export const format = (value, digits = 2) => value == null ? '' : String(Number(value.toFixed(digits)));
const perInch = { in: 1, '"': 1, '″': 1, cm: 2.54, mm: 25.4, pt: 72.27 };
// A number in `unit`, or with a unit of its own as in "2 cm". Without `unit` it must be a plain number.
export function parse(text, unit = 'in') {
  const [, number, own] = /^\s*(\d+[.,]?\d*|[.,]\d+)\s*(in|"|″|cm|mm|pt)?\s*$/i.exec(text) ?? [];
  if (!number || (own && !unit)) return NaN;
  return Number(number.replace(',', '.')) * (own ? perInch[unit] / perInch[own.toLowerCase()] : 1);
}
export const clean = n => Number(n.toFixed(4)) + 0; // Adding 0 turns -0 into 0.
export const pick = (from, keys) => Object.fromEntries(keys.map(key => [key, from[key]]));

// The next multiple of the step in that direction, so 1.37 goes to 1.4 and 1.4 to 1.5.
export function stepTo(value, step, direction) {
  const n = value / step;
  return clean((direction > 0 ? Math.floor(n + 1e-6) + 1 : Math.ceil(n - 1e-6) - 1) * step);
}

export const marginsFit = ({ width, height }, { left, right, top, bottom }) =>
  width - left - right >= minText - 0.005 && height - top - bottom >= minText - 0.005;

// Turning the sheet moves each margin with its edge.
export const rotateMargins = (m, landscape) => landscape
  ? { left: m.bottom, right: m.top, top: m.left, bottom: m.right }
  : { left: m.top, right: m.bottom, top: m.right, bottom: m.left };

export function readCustomMargins() {
  try {
    const saved = JSON.parse(localStorage.getItem(customMarginsKey));
    return saved && sides.every(side => Number.isFinite(saved[side]) && saved[side] >= 0) ? pick(saved, sides) : null;
  } catch {
    return null;
  }
}

export function saveCustomMargins(margins) {
  try {
    localStorage.setItem(customMarginsKey, JSON.stringify(margins));
  } catch {
    /* Private browsing can refuse storage. The margins still apply. */
  }
}

// A sheet drawn to scale: a menu icon, or the preview with its margin guides.
export function PageSketch({ page, columns = 1, pitch = 1.3, guides = false, stroke = '#475569', ...props }) {
  const { width, height, left, right, top, bottom } = page;
  const gap = columns > 1 ? Math.max(0.2, pitch / 2) : 0;
  const text = width - left - right;
  const column = (text - gap * (columns - 1)) / columns;
  const lines = [];
  if (column > 0) {
    for (let c = 0; c < columns; c++) {
      const x = left + c * (column + gap);
      for (let y = top + pitch / 2; y <= height - bottom - pitch / 4; y += pitch) lines.push(`M${x} ${y}h${column}`);
    }
  }
  return <svg viewBox={`0 0 ${width} ${height}`} fill="none" overflow="visible" {...props}>
    <rect width={width} height={height} rx={guides ? 0 : 0.4} fill="white" stroke={stroke} vectorEffect="non-scaling-stroke" />
    {guides && text > 0 && height - top - bottom > 0 &&
      <rect x={left} y={top} width={text} height={height - top - bottom} stroke="#2563eb" strokeDasharray="3 2" vectorEffect="non-scaling-stroke" />}
    <path d={lines.join('')} stroke={guides ? '#94a3b8' : '#64748b'} strokeWidth={guides ? 1.5 : 1} vectorEffect="non-scaling-stroke" />
  </svg>;
}

// Fields and ruler markers act on the page, so undo there takes back a step of the page. Dialogs keep the undo of their own text.
export function historyKey(event, onHistory) {
  const command = visualShortcut(event.nativeEvent);
  if ((command !== 'undo' && command !== 'redo') || !onHistory || event.target.closest('dialog')) return;
  event.preventDefault();
  onHistory(command);
}

// Text entry with step buttons. The caller owns the text, so half-typed numbers survive.
export function SpinInput({ label, caption = label, text, onText, onStep, value, min = 0, max, invalid, message, inline = false,
  className = '', ...props }) {
  const id = useId();
  return <div className={'relative ' + (inline ? 'flex items-center justify-between gap-1.5 ' : 'grid gap-1 ') + className}>
    <label htmlFor={id} className="whitespace-nowrap">{caption}</label>
    <div className={`flex items-stretch overflow-hidden rounded border bg-white focus-within:ring-2 ${inline ? 'h-6 w-14' : 'h-8'} ${
      invalid ? 'border-red-600 focus-within:ring-red-200' : 'border-slate-500 focus-within:border-blue-600 focus-within:ring-blue-200'} ${
      props.disabled ? 'opacity-50' : ''}`}>
      <input id={id} type="text" role="spinbutton" inputMode="decimal" autoComplete="off" value={text}
        aria-label={caption === label ? undefined : label} aria-invalid={invalid || undefined}
        aria-valuenow={value ?? undefined} aria-valuemin={min} aria-valuemax={max}
        onChange={event => onText(event.target.value)}
        onKeyDown={event => {
          if (event.key !== 'ArrowUp' && event.key !== 'ArrowDown') return;
          event.preventDefault();
          onStep(event.key === 'ArrowUp' ? 1 : -1);
        }}
        className="w-full min-w-0 bg-transparent pl-1.5 tabular-nums text-slate-900 placeholder:text-slate-500 focus:outline-none" {...props} />
      <span className={`flex shrink-0 flex-col border-l border-slate-200 ${inline ? 'w-4' : 'w-6'}`}>
        {[[1, 'Increase', ChevronUp], [-1, 'Decrease', ChevronDown]].map(([direction, verb, Icon]) =>
          <button key={verb} type="button" tabIndex={-1} disabled={props.disabled} aria-label={`${verb} ${label.charAt(0).toLowerCase()}${label.slice(1)}`}
            onMouseDown={event => event.preventDefault()} onClick={() => onStep(direction)}
            className="flex flex-1 items-center justify-center text-slate-600 enabled:hover:bg-slate-100 enabled:active:bg-slate-200">
            <Icon size={inline ? 10 : 12} strokeWidth={2.5} aria-hidden="true" />
          </button>)}
      </span>
    </div>
    {message && <span role="alert" className="absolute right-0 top-full z-20 mt-1 whitespace-nowrap rounded bg-slate-900 px-2 py-1 text-white">{message}</span>}
  </div>;
}

// A live field: a valid number applies while it is typed, and leaving the field shows the value in force. Leaving it with
// a number that cannot be used brings back the value from before, not what its first digits happened to set.
// With `nullable`, an empty field means the document default.
export function NumberField({ value, onChange, min = 0, max, step, digits, unit = 'in', nullable = false, ...props }) {
  const [draft, setDraft] = useState(null);
  const gesture = useRef(undefined);
  const sent = useRef(undefined);
  const start = useRef(null);
  const valid = n => n >= min - 1e-6 && n <= max + 1e-6;
  const send = next => {
    sent.current = next;
    if (next !== value) onChange(next, gesture.current);
  };
  useEffect(() => {
    // Undo, the ruler or a new selection changed the value. Tolerate rounding in the document.
    if (value !== sent.current && !(Math.abs(value - sent.current) < 0.02)) setDraft(null);
  }, [value]);
  const typed = draft == null ? value : parse(draft, unit);
  const empty = draft?.trim() === '' && nullable;
  const invalid = draft != null && !empty && !valid(typed);
  const range = `${format(min, digits)} to ${format(max, digits)}`;
  return <SpinInput {...props} value={value} min={min} max={max} text={draft ?? format(value, digits)}
    placeholder={nullable ? 'Auto' : undefined}
    invalid={invalid} message={invalid && Number.isFinite(typed) ? `Enter ${range} ${unit}` : null}
    title={`${props.label}: ${range}`}
    onFocus={() => { gesture.current = {}; start.current = value; }}
    onBlur={() => {
      if (invalid) send(start.current);
      gesture.current = undefined;
      setDraft(null);
    }}
    onText={text => {
      gesture.current ??= {};
      setDraft(text);
      if (nullable && !text.trim()) send(null);
      else if (valid(parse(text, unit))) send(clean(parse(text, unit)));
    }}
    onStep={direction => {
      const from = Number.isFinite(typed) ? typed : value ?? 0;
      const next = Math.min(max, Math.max(min, stepTo(from, step, direction)));
      if (gesture.current) setDraft(format(next, digits));
      send(next);
    }} />;
}

export function LayoutDialog({ title, onClose, onSubmit, valid, children, extra, wide = false }) {
  const dialog = useModalDialog();
  const id = useId();
  useLayoutEffect(() => {
    const first = dialog.current.querySelector('[data-first]');
    first.focus();
    first.select?.();
  }, []);
  const onKeyDown = event => {
    if (event.key === 'Escape') {
      event.preventDefault();
      event.stopPropagation();
      onClose();
    } else if (event.key === 'Tab') {
      const all = [...dialog.current.querySelectorAll('input, select, button')].filter(el => !el.disabled && el.tabIndex >= 0 &&
        // The keyboard reaches a radio group through its checked choice.
        (el.type !== 'radio' || el.checked));
      const last = all[all.length - 1];
      if (document.activeElement !== (event.shiftKey ? all[0] : last)) return;
      event.preventDefault();
      (event.shiftKey ? last : all[0]).focus();
    }
  };
  return <dialog ref={dialog} role="dialog" aria-modal="true" aria-labelledby={id} onKeyDown={onKeyDown}
    onCancel={event => { event.preventDefault(); onClose(); }}
    className={`m-auto max-h-[calc(100dvh-1rem)] w-[calc(100vw-1rem)] overflow-auto rounded-lg border border-slate-200 bg-white p-0 text-xs text-slate-700 shadow-xl backdrop:bg-black/40 ${wide ? 'max-w-xl' : 'max-w-sm'}`}>
    <form noValidate onSubmit={event => {
      event.preventDefault();
      if (!valid) return;
      onSubmit();
      onClose();
    }}>
      <div className="flex items-center justify-between border-b border-slate-200 px-4 py-2.5">
        <h2 id={id} className="text-sm font-semibold text-slate-800">{title}</h2>
        <button type="button" onClick={onClose} aria-label="Close" title="Close" className="rounded p-1 text-slate-600 hover:bg-slate-100">
          <X size={16} aria-hidden="true" />
        </button>
      </div>
      <div className="p-4">{children}</div>
      <div className="flex items-center gap-2 border-t border-slate-200 bg-slate-50 px-4 py-3">
        {extra}
        <button type="button" onClick={onClose} className="ml-auto h-8 rounded border border-slate-500 bg-white px-4 font-medium hover:bg-slate-100">Cancel</button>
        <button type="submit" disabled={!valid} className="h-8 rounded bg-blue-700 px-5 font-medium text-white hover:bg-blue-800 disabled:opacity-50">OK</button>
      </div>
    </form>
  </dialog>;
}
