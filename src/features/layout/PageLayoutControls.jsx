import React, { useEffect, useRef, useState } from 'react';
import { marginLimit, sides } from './pageLayout';
import './pageLayout.css';

const label = field => field.charAt(0).toUpperCase() + field.slice(1) + ' margin';
const display = value => Number(value.toFixed(4));

function MarginField({ model, side, onChange }) {
  const value = display(model[side]);
  const [input, setInput] = useState(String(value));
  useEffect(() => setInput(String(value)), [value]);
  return <label>{label(side)} (in)
    <input type="number" min="0" max={marginLimit(model, side)} step="any" value={input}
      onChange={event => {
        setInput(event.target.value);
        if (event.target.validity.valid) onChange(side, event.target.valueAsNumber);
      }}
      onBlur={() => setInput(String(value))} />
  </label>;
}

export function PageLayoutControls({ model, onChange }) {
  return <details className="texure-layout-controls">
    <summary>Page layout</summary>
    {model ? <div className="texure-layout-fields">
      {sides.map(side => <MarginField key={side} model={model} side={side} onChange={onChange} />)}
      <label>Line spacing
        <select value={model.spacing} onChange={e => onChange('spacing', Number(e.target.value))}>
          {[...new Set([1, 1.15, 1.5, 2, model.spacing])].sort((a, b) => a - b).map(n => <option key={n} value={n}>{n}×</option>)}
        </select>
      </label>
    </div> : <p>Edit this custom page layout in Source.</p>}
  </details>;
}

export function pageStyle(model, zoom) {
  const style = { '--ruler-width': 100 * zoom + '%' };
  if (!model) return style;
  return { ...style, '--page-width': model.width + 'in', '--page-height': model.height + 'in',
    '--page-left': (100 * model.left / model.width) + '%', '--page-right': (100 * model.right / model.width) + '%',
    '--page-top': model.top + 'in', '--page-bottom': model.bottom + 'in',
    '--page-font': model.font + 'pt', '--page-leading': model.spacing * model.baseline / model.font };
}

export function PageRuler({ model, onChange }) {
  const gesture = useRef(null);
  if (!model) return null;
  return <div className="texure-page-ruler" role="group" aria-label="Page ruler in inches"
    style={{ '--inch': (100 / model.width) + '%' }}>
    {Array.from({ length: Math.ceil(model.width) }, (_, i) =>
      <span aria-hidden="true" key={i} style={{ left: (100 * i / model.width) + '%' }}>{i}</span>)}
    {['left', 'right'].map(side => {
      const limit = marginLimit(model, side);
      return <input key={side} type="range" dir={side === 'right' ? 'rtl' : 'ltr'}
        aria-label={label(side) + ' ruler'} aria-valuetext={display(model[side]) + ' inches'}
        min={0} max={limit} step="any" value={model[side]} title={label(side) + ' (inches)'}
        style={{ [side]: '-12px', width: `calc(${100 * limit / model.width}% + 24px)` }}
        onPointerDown={e => { if (e.button === 0) gesture.current = {}; }}
        onPointerUp={() => { gesture.current = null; }}
        onPointerCancel={() => { gesture.current = null; }}
        onLostPointerCapture={() => { gesture.current = null; }}
        onKeyDown={e => {
          const towardsRight = side === 'left' ? 1 : -1;
          const steps = { ArrowLeft: -towardsRight, ArrowRight: towardsRight, ArrowUp: 1, ArrowDown: -1, PageUp: 10, PageDown: -10 };
          const n = steps[e.key];
          if (!n && e.key !== 'Home' && e.key !== 'End') return;
          e.preventDefault();
          const value = n ? Math.round((model[side] + n * 0.05) * 100) / 100 : e.key === 'Home' ? 0 : limit;
          onChange(side, Math.min(limit, Math.max(0, value)));
        }}
        onChange={e => onChange(side, Math.min(limit, Math.round(e.target.valueAsNumber * 20) / 20), gesture.current)} />;
    })}
  </div>;
}
