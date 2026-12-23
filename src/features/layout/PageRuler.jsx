import React, { useRef, useState } from 'react';
import { marginLimit } from './pageLayout';
import { clean, format, historyKey, minText, stepTo } from './layoutParts';
import './pageLayout.css';

const columnGap = 10 / 72.27; // \columnsep in the standard classes.

// Variables for the element that holds the rulers and the page. Its width is the page at 100%; the rulers follow the zoom.
export function pageStyle(page, zoom) {
  const style = { '--page-zoom': zoom, '--ruler-width': 100 * zoom + '%' };
  if (!page) return style;
  return { ...style, '--page-width': page.width + 'in', '--page-height': page.height + 'in',
    '--page-left': (100 * page.left / page.width) + '%', '--page-right': (100 * page.right / page.width) + '%',
    '--page-top': page.top + 'in', '--page-bottom': page.bottom + 'in',
    '--page-columns': page.columns > 1 ? page.columns : 'auto', '--page-font': page.font + 'pt', '--page-leading': page.spacing * page.baseline / page.font };
}

// A handle turns a place on the page into a value: value = sign * (place - base), all in inches.
function marginHandle(page, side) {
  const far = side === 'right' || side === 'bottom';
  return {
    key: side, name: `${side[0].toUpperCase()}${side.slice(1)} margin`, label: `${side[0].toUpperCase()}${side.slice(1)} margin ruler`, kind: 'margin',
    sign: far ? -1 : 1, base: side === 'right' ? page.width : side === 'bottom' ? page.height : 0,
    value: page[side], min: 0, max: Math.max(0, marginLimit(page, side)), patch: value => ({ [side]: value }),
  };
}

function indentHandles(page, paragraph) {
  const width = (page.width - page.left - page.right - columnGap * (page.columns - 1)) / page.columns;
  const left = paragraph.left ?? 0;
  const right = paragraph.right ?? 0;
  const first = paragraph.firstLine ?? 0;
  const room = width - minText / 2;
  const handle = (key, name, sign, base, value, min, max, auto, patch) =>
    ({ key, name, label: name, kind: key, paragraph: true, sign, base, value, min: clean(min), max: clean(Math.max(min, max)), auto, patch });
  return [
    handle('first', 'First line indent', 1, page.left + left, first, -left, room - left - right, paragraph.firstLine == null,
      value => ({ firstLine: value })),
    // The first line keeps its place while the other lines move.
    handle('hanging', 'Hanging indent', 1, page.left, left, 0, room - right, paragraph.left == null,
      value => ({ left: value, firstLine: clean(left + first - value) })),
    handle('indent', 'Left indent', 1, page.left, left, Math.max(0, -first), room - right - Math.max(0, first), paragraph.left == null,
      value => ({ left: value })),
    handle('right-indent', 'Right indent', -1, page.left + width, right, 0, room - left - Math.max(0, first), paragraph.right == null,
      value => ({ right: value })),
  ];
}

const markers = {
  first: 'M1 .5h10v4L6 9.5 1 4.5z',
  hanging: 'M1 9.5h10v-4L6 .5 1 5.5z',
  indent: 'M1 .5h10v5H1z',
  'right-indent': 'M1 9.5h10v-4L6 .5 1 5.5z',
};

const clamp = (handle, value) => clean(Math.min(handle.max, Math.max(handle.min, value)));

function Ruler({ name, vertical = false, length, origin, areas, handles, onPage, onParagraph, onPageSetup, onHistory, className }) {
  const drag = useRef(null);
  const keys = useRef(null);
  const [active, setActive] = useState(null);
  const send = (handle, value, gesture) => (handle.paragraph ? onParagraph : onPage)(handle.patch(value), gesture);
  const place = value => (100 * value / length) + '%';
  const at = vertical ? 'top' : 'left';

  const start = (event, handle) => {
    if (event.button !== 0) return;
    event.currentTarget.setPointerCapture?.(event.pointerId);
    const box = event.currentTarget.closest('[role="group"]').getBoundingClientRect();
    const pointer = vertical ? event.clientY : event.clientX;
    const scale = (vertical ? box.height : box.width) / length;
    // Everything is measured from here: a paragraph handle must keep the first line where it was when the drag began.
    drag.current = { handle, gesture: {}, pointer, scale, sent: handle.value, moved: false };
    setActive(handle.key);
  };
  const move = event => {
    const now = drag.current;
    if (!now) return;
    const distance = (vertical ? event.clientY : event.clientX) - now.pointer;
    // A click or double-click with an unsteady hand is not a drag.
    if (!now.moved && Math.abs(distance) < 3) return;
    now.moved = true;
    const step = event.altKey ? 0.01 : 0.05;
    const raw = now.handle.value + now.handle.sign * distance / now.scale;
    const value = clamp(now.handle, Math.round(raw / step) * step);
    if (value === now.sent) return;
    now.sent = value;
    send(now.handle, value, now.gesture);
  };
  const stop = () => {
    drag.current = null;
    setActive(null);
  };
  const press = (event, handle) => {
    // The arrow moves the handle that way, whichever edge its value is measured from. Across the ruler, up means more.
    const along = vertical ? { ArrowDown: 1, ArrowUp: -1 } : { ArrowRight: 1, ArrowLeft: -1 };
    const across = vertical ? { ArrowRight: 1, ArrowLeft: -1 } : { ArrowUp: 1, ArrowDown: -1 };
    const direction = along[event.key] ? along[event.key] * handle.sign : across[event.key];
    let value;
    if (direction) value = stepTo(handle.value, event.altKey ? 0.01 : 0.05, direction);
    else if (event.key === 'PageUp' || event.key === 'PageDown') value = stepTo(handle.value, 0.5, event.key === 'PageUp' ? 1 : -1);
    else if (event.key === 'Home') value = handle.min;
    else if (event.key === 'End') value = handle.max;
    else return;
    event.preventDefault();
    // Holding a key is one undo step.
    if (!event.repeat || !keys.current) keys.current = {};
    value = clamp(handle, value);
    if (value !== handle.value) send(handle, value, keys.current);
  };

  const numbers = [];
  for (let n = Math.ceil(0.15 - origin); n <= length - origin - 0.15; n++) if (n) numbers.push(n);
  const ticks = { eighth: '', quarter: '', half: '' };
  for (let n = Math.ceil(0.1 - origin * 8); n <= (length - origin) * 8 - 0.1; n++) {
    if (n % 8 === 0) continue;
    const [kind, size] = n % 4 === 0 ? ['half', 7] : n % 2 === 0 ? ['quarter', 3] : ['eighth', 3];
    const [x, y] = [origin + n / 8, 9 - size / 2];
    ticks[kind] += vertical ? `M${y} ${x}h${size}` : `M${x} ${y}v${size}`;
  }

  const shown = handles.find(handle => handle.key === active);
  return <div role="group" aria-label={name} className={'texure-ruler ' + className} onMouseDown={event => event.preventDefault()}
    onKeyDown={event => historyKey(event, onHistory)} onDoubleClick={() => onPageSetup?.()}>
    <svg aria-hidden="true" viewBox={vertical ? `0 0 18 ${length}` : `0 0 ${length} 18`} preserveAspectRatio="none">
      {areas.map(([from, size]) => <rect key={from} fill="white"
        {...(vertical ? { y: from, height: Math.max(0, size), width: 18 } : { x: from, width: Math.max(0, size), height: 18 })} />)}
      {Object.entries(ticks).map(([kind, path]) => <path key={kind} className={kind} d={path} />)}
    </svg>
    {numbers.map(n => <span key={n} aria-hidden="true" className="texure-ruler-number" style={{ [at]: place(origin + n) }}>{Math.abs(n)}</span>)}
    {handles.map(handle => <div key={handle.key} data-kind={handle.kind} data-active={active === handle.key || undefined} title={handle.name}
      className="texure-ruler-handle" style={{ [at]: place(handle.base + handle.sign * handle.value) }}
      onPointerDown={event => start(event, handle)} onPointerMove={move} onPointerUp={stop} onPointerCancel={stop} onLostPointerCapture={stop}>
      {markers[handle.kind] && <svg aria-hidden="true" viewBox={`0 0 12 ${handle.kind === 'indent' ? 6 : 10}`} data-auto={handle.auto || undefined}>
        <path d={markers[handle.kind]} />
      </svg>}
      <input type="range" aria-label={handle.label} aria-orientation={vertical ? 'vertical' : undefined}
        aria-valuetext={handle.auto ? 'Auto' : format(handle.value) + ' inches'} min={handle.min} max={handle.max} step="any" value={handle.value}
        onFocus={() => setActive(handle.key)} onBlur={() => setActive(null)}
        onKeyDown={event => press(event, handle)}
        // Assistive technology sets the value without keys.
        onChange={event => send(handle, clamp(handle, Math.round(event.target.valueAsNumber * 20) / 20))} />
    </div>)}
    {shown && <div className="texure-ruler-guide" aria-hidden="true" style={{ [at]: place(shown.base + shown.sign * shown.value) }}>
      <output>{format(shown.value)} in</output>
    </div>}
  </div>;
}

export function PageRuler({ page, paragraph, onPage, onParagraph, onPageSetup, onHistory }) {
  if (!page) return null;
  const columns = page.columns ?? 1;
  const width = (page.width - page.left - page.right - columnGap * (columns - 1)) / columns;
  return <Ruler name="Page ruler in inches" className="texure-page-ruler" length={page.width} origin={page.left}
    areas={Array.from({ length: columns }, (_, i) => [page.left + i * (width + columnGap), width])}
    handles={[marginHandle(page, 'left'), marginHandle(page, 'right'), ...(paragraph ? indentHandles({ ...page, columns }, paragraph) : [])]}
    onPage={onPage} onParagraph={onParagraph} onPageSetup={onPageSetup} onHistory={onHistory} />;
}

export function VerticalRuler({ page, onPage, onPageSetup, onHistory }) {
  if (!page) return null;
  return <div className="texure-vertical-place">
    <Ruler vertical name="Vertical ruler in inches" className="texure-vertical-ruler" length={page.height} origin={page.top}
      areas={[[page.top, page.height - page.top - page.bottom]]}
      handles={[marginHandle(page, 'top'), marginHandle(page, 'bottom')]} onPage={onPage} onPageSetup={onPageSetup} onHistory={onHistory} />
  </div>;
}
