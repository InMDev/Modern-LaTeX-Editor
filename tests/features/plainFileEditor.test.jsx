import React, { useState } from 'react';
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, expect, it } from 'vitest';
import PlainFileEditor from '../../src/features/projects/PlainFileEditor';
import { openHistory } from '../../src/features/source/fileHistory';

// jsdom does not measure text.
Range.prototype.getBoundingClientRect ??= () => ({ height: 0 });
afterEach(cleanup);

it('keeps the undo history of a plain file while another file is open, and leaves outside changes alone', () => {
  const histories = new Map();
  let setFiles, files;
  function Host({ path }) {
    [files, setFiles] = useState({ 'refs.bib': '@misc{a}\n\n@misc{b}\n', 'notes.txt': 'Notes' });
    const [request, setRequest] = useState(null);
    return <PlainFileEditor key={path} history={openHistory(histories, path, files[path])} value={files[path]} inputRef={{ current: null }}
      onChange={text => setFiles(current => ({ ...current, [path]: text }))} selectionRequest={request} setSelectionRequest={setRequest} />;
  }
  const { rerender } = render(<Host path="refs.bib" />);
  const field = () => screen.getByRole('textbox', { name: 'LaTeX source' });
  const undo = target => fireEvent.keyDown(target, { key: 'z', ctrlKey: true });
  fireEvent.change(field(), { target: { value: '@misc{first}\n\n@misc{b}\n' } });
  rerender(<Host path="notes.txt" />);
  fireEvent.change(field(), { target: { value: 'Notes changed' } });
  rerender(<Host path="refs.bib" />);
  // The bibliography dialog adds an entry.
  act(() => setFiles(current => ({ ...current, 'refs.bib': current['refs.bib'] + '\n@misc{c}\n' })));
  undo(field());
  expect(files).toEqual({ 'refs.bib': '@misc{a}\n\n@misc{b}\n\n@misc{c}\n', 'notes.txt': 'Notes changed' });
  undo(field());
  expect(files['refs.bib']).toContain('@misc{c}');
  rerender(<Host path="notes.txt" />);
  // The focus can be on a button of the sidebar.
  undo(document.body);
  expect(files['notes.txt']).toBe('Notes');
  fireEvent.keyDown(document.body, { key: 'z', ctrlKey: true, shiftKey: true });
  expect(files['notes.txt']).toBe('Notes changed');
});
