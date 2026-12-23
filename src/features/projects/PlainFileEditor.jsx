import React, { useEffect } from 'react';
import LatexSourceEditor from '../source/LatexSourceEditor';
import { absorb, placeOfChange, recordTyping, travel } from '../source/fileHistory';
import { useHistoryKeys } from '../source/useHistoryKeys';

// Text files without a visual page, such as .bib and .sty.
export default function PlainFileEditor({ history, value, onChange, setSelectionRequest, ...props }) {
  useEffect(() => absorb(history, value), [history, value]);
  const run = direction => {
    const before = history.now.source;
    const entry = travel(history, direction, null, state => state.source !== before);
    if (!entry) return;
    onChange(entry.source);
    const place = placeOfChange(before, entry.source);
    setSelectionRequest({ start: place, end: place });
  };
  useHistoryKeys(run);
  return <LatexSourceEditor {...props} value={value} onHistory={run} navigate={setSelectionRequest} onNavigated={() => setSelectionRequest(null)}
    onChange={(text, inputType, caret) => {
      recordTyping(history, text, inputType, caret);
      onChange(text);
    }} />;
}
