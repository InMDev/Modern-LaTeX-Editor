import React, { useState } from 'react';
import { escapeLatex, readFootnote } from '../../lib/latex';
import { useModalDialog } from '../compiler/useModalDialog';

export default function FootnoteDialog({ note, onSave, onCancel }) {
  const dialog = useModalDialog();
  const [text, setText] = useState(note.text);
  const command = note.prefix + (note.raw ? text : escapeLatex(text)) + '}';
  const valid = !note.raw || Boolean(readFootnote(command));

  return (
    <dialog ref={dialog} aria-labelledby="footnote-title" onCancel={onCancel}
      className="m-auto w-[min(92vw,28rem)] rounded-lg border bg-white p-4 text-slate-900 shadow-xl backdrop:bg-black/40">
      <form onSubmit={(event) => {
        event.preventDefault();
        if (valid) {
          dialog.current.close();
          onSave(command);
        }
      }}>
        <h2 id="footnote-title" className="mb-3 font-semibold">{note.marker ? 'Edit footnote' : 'Insert footnote'}</h2>
        <label className="block text-sm font-medium">
          {note.raw ? 'Footnote LaTeX' : 'Footnote text'}
          <textarea autoFocus value={text} onChange={(event) => setText(event.target.value)} rows={3}
            aria-invalid={!valid} aria-describedby={valid ? undefined : 'footnote-error'}
            className="mt-1 block w-full rounded border p-2" />
        </label>
        {!valid && <p id="footnote-error" className="text-sm text-red-700">Check for unmatched braces or a comment hiding the closing brace.</p>}
        <div className="mt-3 flex justify-end gap-2">
          <button type="button" onClick={onCancel} className="rounded border px-3 py-1">Cancel</button>
          <button type="submit" disabled={!valid || !text.trim()} className="rounded bg-blue-700 px-3 py-1 text-white disabled:opacity-50">
            {note.marker ? 'Save footnote' : 'Insert footnote'}
          </button>
        </div>
      </form>
    </dialog>
  );
}
