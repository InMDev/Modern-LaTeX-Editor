import React, { useMemo, useRef, useState } from 'react';
import { useModalDialog } from '../compiler/useModalDialog';
import { addTikz, changeTikz, parseTikz, tikzElementLimit } from '../../lib/tikz';
import { tikzDescription, tikzSvg, tikzViewBox } from '../../lib/tikzDrawing';
import './tikz.css';

export default function TikzDialog({ raw, onChange, onClose, onCode, onHistory }) {
  const dialog = useModalDialog();
  const model = useMemo(() => parseTikz(raw), [raw]);
  const [index, setIndex] = useState(0);
  const [kind, setKind] = useState('node');
  const [ends, setEnds] = useState([]);
  const drag = useRef(null);
  const canvas = useRef(null);
  const selected = Math.min(index, model.elements.length - 1);
  const item = model.elements[selected];
  const names = Array.from(model.nodes.keys());
  const from = names.includes(ends[0]) ? ends[0] : names[0];
  const to = names.includes(ends[1]) ? ends[1] : names.find(name => name !== from);
  const [frozenView, setFrozenView] = useState(null);
  const view = frozenView || tikzViewBox(model, 0.6);

  function startDrag(event) {
    if (event.button !== 0 || drag.current) return;
    const target = event.target.closest('[data-element],[data-resize]');
    if (!target) return;
    const resize = target.hasAttribute('data-resize');
    const i = Number(resize ? target.dataset.resize : target.dataset.element);
    // Screen CTM includes viewBox letterboxing and CSS transforms at the actual pointer target.
    const inverse = canvas.current.querySelector('svg').getScreenCTM()?.inverse();
    if (!inverse) return;
    drag.current = { model, index: i, id: event.pointerId, inverse, resize, x: event.clientX, y: event.clientY };
    setFrozenView(view);
    setIndex(i);
    canvas.current.focus();
    canvas.current.setPointerCapture(event.pointerId);
    event.preventDefault();
  }
  function moveDrag(event) {
    const d = drag.current;
    if (!d || d.id !== event.pointerId) return;
    const delta = new DOMPoint(event.clientX - d.x, event.clientY - d.y, 0, 0).matrixTransform(d.inverse);
    const result = changeTikz(d.model, d.index, d.resize ? 'resize' : 'move', delta.x, -delta.y);
    onChange(result, d);
  }
  function endDrag(event) {
    if (drag.current?.id !== event.pointerId) return;
    drag.current = null;
    setFrozenView(null);
  }
  function onKey(event) {
    const steps = { ArrowRight: [.1, 0], ArrowLeft: [-.1, 0], ArrowUp: [0, .1], ArrowDown: [0, -.1] };
    if (!item || event.ctrlKey || event.metaKey || event.altKey) return;
    if (Object.hasOwn(steps, event.key)) {
      event.preventDefault();
      onChange(changeTikz(model, selected, event.shiftKey ? 'resize' : 'move', ...steps[event.key]));
    } else if (event.key === 'Delete' || event.key === 'Backspace') {
      event.preventDefault();
      onChange(changeTikz(model, selected, 'delete'));
    }
  }

  return <dialog ref={dialog} aria-labelledby="tikz-title" onCancel={onClose}
    onKeyDown={event => {
      const key = event.key.toLowerCase();
      if ((event.ctrlKey || event.metaKey) && !event.altKey && (key === 'z' || key === 'y')) {
        event.preventDefault();
        onHistory(key === 'y' || event.shiftKey ? 'redo' : 'undo');
      }
    }} className="texure-tikz-dialog m-auto rounded-lg border bg-white p-4 shadow-xl backdrop:bg-black/40">
    <div className="flex items-center justify-between gap-3">
      <h2 id="tikz-title" className="font-semibold">Edit TikZ diagram</h2>
      <button type="button" onClick={onCode}>Edit code</button>
    </div>
    <div className="texure-tikz-canvas" ref={canvas} tabIndex={0} role="group" aria-label="Diagram canvas"
      aria-describedby="tikz-keys" onPointerDown={startDrag} onPointerMove={moveDrag}
      onPointerUp={endDrag} onPointerCancel={endDrag} onLostPointerCapture={endDrag} onKeyDown={onKey}
      dangerouslySetInnerHTML={{ __html: tikzSvg(model, view, selected) }} />
    <p className="text-xs text-slate-600" id="tikz-keys">Drag an element to move it or its handle to resize it. On the canvas, use arrow keys to move and Shift + arrow keys to resize.</p>
    <div className="my-3 flex flex-wrap items-end gap-2">
      <label>Element<select value={selected} onChange={e => { setIndex(Number(e.target.value)); canvas.current.focus(); }}>
        {!item && <option value="-1">No elements</option>}
        {model.elements.map((el, i) => <option key={i} value={i}>{i + 1}. {tikzDescription(el)}</option>)}
      </select></label>
      {item?.kind === 'node' && <label>Node label<input type="text" maxLength={80} value={model.source.slice(...item.labelRange)}
        onChange={e => {
          const next = changeTikz(model, selected, 'label', e.target.value);
          if (next === raw && e.target.value !== model.source.slice(...item.labelRange)) {
            e.target.setCustomValidity('Use plain letters, numbers and punctuation, or edit the label in code.');
            e.target.reportValidity();
          } else {
            e.target.setCustomValidity('');
            onChange(next);
          }
        }} /></label>}
      <button type="button" disabled={!item} onClick={() => onChange(changeTikz(model, selected, 'delete'))}>Remove element</button>
    </div>
    <div className="flex flex-wrap items-end gap-2">
      <label>Add<select value={kind} onChange={e => setKind(e.target.value)}>
        {['node', 'line', 'edge', 'rectangle', 'circle', 'ellipse', 'axes'].map(k =>
          <option key={k} value={k} disabled={k === 'edge' && names.length < 2}>{k[0].toUpperCase() + k.slice(1)}</option>)}
      </select></label>
      {kind === 'edge' && ['From', 'To'].map((text, i) => <label key={text}>{text}<select value={(i ? to : from) || ''}
        onChange={e => setEnds(i ? [from, e.target.value] : [e.target.value, to])}>
        {names.map(n => <option key={n}>{n}</option>)}</select></label>)}
      <button type="button" disabled={model.elements.length + (kind === 'axes' ? 2 : 1) > tikzElementLimit || (kind === 'edge' && (!from || !to || from === to))}
        onClick={() => {
          const next = addTikz(model, kind, from, to);
          onChange(next);
          setIndex(model.elements.length);
          canvas.current.focus();
        }}>Add element</button>
      <button type="button" className="ml-auto" onClick={onClose}>Done</button>
    </div>
  </dialog>;
}
