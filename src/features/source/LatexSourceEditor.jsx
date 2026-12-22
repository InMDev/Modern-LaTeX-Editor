import React, { useLayoutEffect, useMemo, useRef } from 'react';
import { highlightLatex } from './highlightLatex';
import './sourceEditor.css';

export default function LatexSourceEditor({ value, onChange }) {
  const inputRef = useRef(null);
  const highlightRef = useRef(null);
  // The native textarea displays every line ending as LF. Match that layout
  // without changing the stored contents of a file the user just opened.
  const displayValue = useMemo(() => value.replace(/\r\n?/g, '\n'), [value]);
  const tokens = useMemo(() => highlightLatex(displayValue), [displayValue]);

  function syncScroll() {
    highlightRef.current.scrollTop = inputRef.current.scrollTop;
    highlightRef.current.scrollLeft = inputRef.current.scrollLeft;
  }

  // A document replacement can clamp the textarea's scroll position.
  useLayoutEffect(syncScroll, [value]);

  return (
    <div className="source-editor">
      <pre ref={highlightRef} className="source-editor__highlight" aria-hidden="true" tabIndex={-1}>
        {tokens.map(({ type, text }, index) => (
          type === 'text' ? text : <span key={index} className={`source-token--${type}`}>{text}</span>
        ))}
        {/* Keep the final blank line measurable, matching the native textarea. */}
        {displayValue.endsWith('\n') ? '\u200b' : null}
      </pre>
      <textarea
        ref={inputRef}
        className="source-editor__input"
        aria-label="LaTeX source"
        value={value}
        onChange={onChange}
        onScroll={syncScroll}
        spellCheck="false"
      />
    </div>
  );
}
