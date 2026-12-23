import React, { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { documentOutline } from '../../lib/customLatex';
import { visualShortcut } from '../../lib/visualShortcuts';
import { editOf } from './fileHistory';
import { highlightLatex } from './highlightLatex';
import { relatedLinks } from './outlineNavigation';
import { sourceOffsets } from './sourceOffsets';
import { useSourceSearch } from './useSourceSearch';
import SourceNavigator from './SourceNavigator';
import SourceLinkMenu from './SourceLinkMenu';
import './sourceEditor.css';

// A box with more text than this waits for a pause, or for another use, before it takes in what is typed on the page.
const LONG = 20_000;
const PAUSE_MS = 300;

function paintMatches(tokens, matches, active, offsets) {
  if (!matches.length) return tokens.map(({ type, text }, index) => type === 'text' ? text :
    <span key={index} className={'source-token--' + type}>{text}</span>);
  let cursor = 0;
  let index = 0;
  const nodes = [];
  function mark(text, key) {
    return <mark key={key} className={index === active ? 'source-match--current' : undefined}>{text}</mark>;
  }
  for (const token of tokens) {
    const end = cursor + token.text.length;
    const pieces = [];
    let from = cursor;
    while (index < matches.length) {
      const start = offsets.toDisplay(matches[index].start);
      const stop = offsets.toDisplay(matches[index].end);
      if (start >= end) break;
      if (start > from) pieces.push(token.text.slice(from - cursor, start - cursor));
      const to = Math.min(stop, end);
      pieces.push(mark(token.text.slice(Math.max(from, start) - cursor, to - cursor), index));
      from = to;
      if (stop > end) break;
      index++;
    }
    pieces.push(token.text.slice(from - cursor));
    nodes.push(<span key={nodes.length} className={token.type === 'text' ? undefined : 'source-token--' + token.type}>{pieces}</span>);
    cursor = end;
  }
  while (index < matches.length) { nodes.push(mark('', nodes.length)); index++; }
  return nodes;
}

function mirrorRangeAt(mirror, offset) {
  const walker = document.createTreeWalker(mirror, NodeFilter.SHOW_TEXT);
  for (let node; (node = walker.nextNode());) {
    if (offset <= node.length) {
      const range = document.createRange();
      range.setStart(node, offset);
      range.collapse(true);
      return range;
    }
    offset -= node.length;
  }
}

// Hit-test the identical syntax layer. Browsers don't expose text nodes inside a textarea.
function offsetAtPoint(input, mirror, x, y) {
  input.style.pointerEvents = 'none';
  mirror.style.pointerEvents = 'auto';
  mirror.style.userSelect = 'text';
  mirror.style.display = 'block';
  try {
    const caret = document.caretPositionFromPoint?.(x, y);
    const range = document.createRange();
    if (caret) range.setEnd(caret.offsetNode, caret.offset);
    else {
      const hit = document.caretRangeFromPoint?.(x, y);
      if (!hit) return null;
      range.setEnd(hit.startContainer, hit.startOffset);
    }
    if (!mirror.contains(range.endContainer)) return null;
    range.setStart(mirror, 0);
    return Math.min(input.value.length, range.toString().length);
  } finally {
    input.style.pointerEvents = '';
    mirror.style.pointerEvents = '';
    mirror.style.userSelect = '';
    mirror.style.display = '';
  }
}

// With `onHistory` the host keeps the undo history. Otherwise it is the browser's own.
export default function LatexSourceEditor({ value, onChange, onHistory, toolsOpen, onCloseTools, navigate, selectionRequest, onNavigated, diagnostics, inputRef: externalRef }) {
  const localRef = useRef(null);
  const inputRef = externalRef || localRef;
  const highlightRef = useRef(null);
  const pendingValue = useRef(null);
  const drawnBox = useRef(null);
  const navigationScroll = useRef(null);
  const [query, setQuery] = useState('');
  const [regex, setRegex] = useState(false);
  const [activeStart, setActiveStart] = useState(null);
  const [position, setPosition] = useState(0);
  const [menu, setMenu] = useState(null);
  const offsets = useMemo(() => sourceOffsets(value), [value]);
  const displayValue = useMemo(() => value.replace(/\r\n?/g, '\n'), [value]);
  // A file from Windows keeps its line endings.
  const allCrlf = useMemo(() => value.includes('\r\n') && !/[^\r]\n|^\n|\r(?!\n)/.test(value), [value]);
  const tokens = useMemo(() => highlightLatex(displayValue), [displayValue]);
  const outline = useMemo(() => toolsOpen ? documentOutline(value) : null, [toolsOpen, value]);
  const { matches, error, pending, replace } = useSourceSearch(value, toolsOpen ? query : '', regex, applyReplacement);
  const next = activeStart === null ? -1 : matches.findIndex(match => match.start >= activeStart);
  const active = activeStart !== null && next < 0 && matches.length ? 0 : next;
  const painted = useMemo(() => paintMatches(tokens, matches, active, offsets), [tokens, matches, active, offsets]);

  // Writes text that did not come from this box into it and keeps the caret at its place. Chromium rebuilds every line
  // for this, and more slowly each time until it has collected the old ones, so not every key on the page of a long file
  // can do it. The highlight always shows the current text, and the box catches up as soon as something else is used.
  function settle() {
    const input = inputRef.current;
    const before = input.value;
    if (before === displayValue) return;
    const { selectionStart, selectionEnd, selectionDirection } = input;
    const { start, removed, inserted } = editOf(before, displayValue);
    const end = start + removed.length;
    const place = (at, inside) => at <= start ? at : at >= end ? at + inserted.length - removed.length : inside;
    input.value = displayValue;
    input.setSelectionRange(place(selectionStart, start), place(selectionEnd, start + inserted.length), selectionDirection);
  }
  useLayoutEffect(() => {
    drawnBox.current = inputRef.current;
    if (displayValue.length < LONG || !document.activeElement?.closest('[contenteditable="true"]')) return settle();
    const timer = setTimeout(settle, PAUSE_MS);
    const uses = ['pointerdown', 'focusin'];
    uses.forEach(use => window.addEventListener(use, settle, true));
    return () => {
      clearTimeout(timer);
      uses.forEach(use => window.removeEventListener(use, settle, true));
    };
  }, [displayValue]);

  useLayoutEffect(() => {
    const registry = globalThis.CSS?.highlights;
    if (!registry || !globalThis.Highlight || !diagnostics?.length) return;
    const ranges = diagnostics.filter(item => item.range && item.severity === 'Error')
      .map(item => ({ start: offsets.toDisplay(item.range.start), end: offsets.toDisplay(item.range.end) }))
      .sort((a, b) => a.start - b.start);
    if (!ranges.length) return;
    const highlight = new Highlight();
    const walker = document.createTreeWalker(highlightRef.current, NodeFilter.SHOW_TEXT);
    let node = walker.nextNode();
    let base = 0;
    const locate = target => {
      while (node && base + node.length < target) {
        base += node.length;
        node = walker.nextNode();
      }
      return node && [node, target - base];
    };
    // Several diagnostics can refer to the same line; highlight their union.
    const merged = [];
    for (const range of ranges) {
      const last = merged.at(-1);
      if (last && range.start <= last.end) last.end = Math.max(last.end, range.end);
      else merged.push(range);
    }
    for (const entry of merged) {
      const first = locate(entry.start);
      const last = locate(entry.end);
      if (!first || !last) continue;
      const range = document.createRange();
      range.setStart(...first);
      range.setEnd(...last);
      highlight.add(range);
    }
    registry.set('texure-compiler-error', highlight);
    return () => registry.delete('texure-compiler-error');
  }, [diagnostics, painted, offsets]);

  const historyHandler = useRef(onHistory);
  historyHandler.current = onHistory;
  useEffect(() => {
    // The Edit menu and touch gestures undo without a key.
    const input = inputRef.current;
    const onBeforeInput = event => {
      if (!historyHandler.current || event.defaultPrevented || !/^history(?:Undo|Redo)$/.test(event.inputType)) return;
      event.preventDefault();
      historyHandler.current(event.inputType === 'historyUndo' ? 'undo' : 'redo');
    };
    input.addEventListener('beforeinput', onBeforeInput);
    return () => input.removeEventListener('beforeinput', onBeforeInput);
  }, []);

  function syncScroll() {
    highlightRef.current.scrollTop = inputRef.current.scrollTop;
    highlightRef.current.scrollLeft = inputRef.current.scrollLeft;
  }

  function selectSource(start, end) {
    const input = inputRef.current;
    const mirror = highlightRef.current;
    settle();
    input.focus({ preventScroll: true });
    input.setSelectionRange(offsets.toDisplay(start), offsets.toDisplay(end));
    syncScroll();
    const rect = mirrorRangeAt(mirror, input.selectionStart)?.getBoundingClientRect();
    const pane = input.getBoundingClientRect();
    if (rect?.height && (rect.top < pane.top || rect.bottom > pane.bottom)) {
      input.scrollTop += rect.top - pane.top - pane.height / 3;
    }
    syncScroll();
    navigationScroll.current = input.scrollTop;
    setPosition(start);
  }

  useLayoutEffect(syncScroll, [value]);
  useLayoutEffect(() => {
    if (!toolsOpen) return;
    settle();
    setPosition(offsets.toSource(inputRef.current.selectionStart));
  }, [toolsOpen]);
  useLayoutEffect(() => {
    if (!selectionRequest) return;
    selectSource(selectionRequest.start, selectionRequest.end ?? selectionRequest.start);
    onNavigated();
  }, [selectionRequest]);

  function applyReplacement(updated, match) {
    const end = match ? match.end + updated.length - value.length : updated.length;
    setActiveStart(match ? end + Number(match.start === end) : null);
    if (updated === value) return;
    const start = match?.start ?? 0;
    selectSource(start, match?.end ?? value.length);
    const text = updated.slice(start, end);
    // A single native edit gives Replace all one undo step in the source editor.
    pendingValue.current = updated;
    try {
      document.execCommand(text ? 'insertText' : 'delete', false, text.replace(/\r\n?/g, '\n'));
    } finally {
      if (pendingValue.current !== null) onChange(updated);
      pendingValue.current = null;
    }
  }

  function move(step) {
    if (!matches.length) return;
    const index = active < 0 ? (step > 0 ? 0 : matches.length - 1) : (active + step + matches.length) % matches.length;
    setActiveStart(matches[index].start);
    navigate(matches[index]);
  }

  function contextMenu(event, keyboard) {
    const input = inputRef.current;
    const mirror = highlightRef.current;
    const bounds = input.getBoundingClientRect();
    const offset = keyboard ? input.selectionStart : offsetAtPoint(input, mirror, event.clientX, event.clientY);
    if (offset === null) return;
    const targets = relatedLinks((outline || documentOutline(value)).links, offsets.toSource(offset));
    if (!targets.length) return;
    event.preventDefault();
    const caret = keyboard && mirrorRangeAt(mirror, offset)?.getBoundingClientRect();
    setMenu({ source: value, targets, x: keyboard ? caret?.left || bounds.left : event.clientX,
      y: keyboard ? caret?.bottom || bounds.top : event.clientY });
  }

  return (
    <div className="source-workspace">
      {toolsOpen && <SourceNavigator outline={outline} position={position} navigate={navigate} onClose={onCloseTools}
        search={{ query, setQuery: text => { setQuery(text); setActiveStart(null); },
          regex, setRegex: enabled => { setRegex(enabled); setActiveStart(null); }, matches, active, error, pending, move, replace }} />}
      <div className={'source-editor' + (matches.length ? ' source-editor--matching' : '')}>
        <pre ref={highlightRef} className="source-editor__highlight" aria-hidden="true" tabIndex={-1}>
          {painted}
          {displayValue.endsWith('\n') ? '\u200b' : null}
        </pre>
        <textarea ref={inputRef} className="source-editor__input" aria-label="LaTeX source" value={drawnBox.current?.value ?? displayValue} spellCheck="false"
          onChange={event => {
            const typed = allCrlf ? event.target.value.replace(/\n/g, '\r\n') : event.target.value;
            const caret = event.target.selectionStart;
            onChange(pendingValue.current ?? typed, event.nativeEvent?.inputType, allCrlf ? sourceOffsets(typed).toSource(caret) : caret);
            pendingValue.current = null;
          }}
          onSelect={event => { if (toolsOpen) setPosition(offsets.toSource(event.target.selectionStart)); }}
          onScroll={() => {
            syncScroll();
            const input = inputRef.current;
            if (toolsOpen && navigationScroll.current !== input.scrollTop) {
              const rect = input.getBoundingClientRect();
              const offset = offsetAtPoint(input, highlightRef.current, rect.left + 17, rect.top + 17);
              if (offset !== null) setPosition(offsets.toSource(offset));
            }
            navigationScroll.current = null;
          }}
          onKeyDown={event => {
            const command = onHistory && visualShortcut(event.nativeEvent);
            if (command === 'undo' || command === 'redo') {
              event.preventDefault();
              onHistory(command);
            }
            if (event.key === 'ContextMenu' || (event.shiftKey && event.key === 'F10')) contextMenu(event, true);
          }}
          onContextMenu={event => contextMenu(event, event.button !== 2)}
        />
        {menu && menu.source === value && <SourceLinkMenu menu={menu} source={value} navigate={navigate}
          onClose={focus => { setMenu(null); if (focus) inputRef.current.focus(); }} />}
      </div>
    </div>
  );
}
