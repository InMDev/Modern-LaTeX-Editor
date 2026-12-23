import React, { useState } from 'react';
import { clean, format, LayoutDialog, maxIndent, maxSpacing, parse, SpinInput, stepTo } from './layoutParts';

const fields = ['left', 'right', 'firstLine', 'before', 'after'];

export function ParagraphDialog({ paragraph, onParagraph, onClose }) {
  const { firstLine = null } = paragraph ?? {};
  const [draft, setDraft] = useState(() => ({
    left: format(paragraph?.left), right: format(paragraph?.right),
    before: format(paragraph?.before, 1), after: format(paragraph?.after, 1),
    special: firstLine == null ? 'auto' : Math.abs(firstLine) < 0.005 ? 'none' : firstLine > 0 ? 'first' : 'hanging',
    by: firstLine ? format(Math.abs(firstLine)) : '',
  }));
  const set = patch => setDraft(old => ({ ...old, ...patch }));
  const digits = key => key === 'before' || key === 'after' ? 1 : 2;
  // An empty field is the document default; a field left alone keeps the exact number behind its rounded text.
  const number = key => !draft[key].trim() ? null
    : draft[key] === format(paragraph?.[key], digits(key)) ? paragraph[key] : clean(parse(draft[key], digits(key) === 1 ? 'pt' : 'in'));
  const indented = draft.special === 'first' || draft.special === 'hanging';
  const by = firstLine && draft.by === format(Math.abs(firstLine)) ? Math.abs(firstLine) : clean(parse(draft.by));
  const values = {
    left: number('left'), right: number('right'), before: number('before'), after: number('after'),
    firstLine: draft.special === 'auto' ? null : !indented || !by ? 0 : draft.special === 'first' ? by : -by,
  };
  const max = { left: maxIndent, right: maxIndent, before: maxSpacing, after: maxSpacing };
  // Negative lengths can come from the source. They are only refused as new input.
  const bad = key => values[key] !== (paragraph?.[key] ?? null) && values[key] !== null && !(values[key] >= 0 && values[key] <= max[key]);
  const badBy = indented && !(parse(draft.by) <= maxIndent);
  const message = bad('left') || bad('right') || badBy ? `Enter each indent as a number from 0 to ${maxIndent} in.`
    : bad('before') || bad('after') ? `Enter spacing as a number from 0 to ${maxSpacing} pt.` : null;
  // A hanging first line reaches back from the left indent, so it needs that much room.
  const raised = !message && draft.special === 'hanging' && (values.left ?? 0) < -values.firstLine - 0.005;
  if (raised) values.left = -values.firstLine;

  const apply = () => {
    const patch = {};
    for (const key of fields) if (values[key] !== (paragraph?.[key] ?? null)) patch[key] = values[key];
    if (Object.keys(patch).length) onParagraph(patch);
  };
  const field = (key, label, unit, rest) => <SpinInput key={key} label={`${label} (${unit})`} placeholder="Auto" text={draft[key]} value={values[key]}
    max={max[key]} invalid={bad(key)} onText={text => set({ [key]: text })}
    onStep={direction => set({ [key]: format(Math.min(max[key], Math.max(0, stepTo(values[key] || 0, unit === 'pt' ? 6 : 0.1, direction))), digits(key)) })} {...rest} />;
  const legend = 'mb-1.5 font-semibold text-slate-800';

  return <LayoutDialog title="Paragraph" onClose={onClose} onSubmit={apply} valid={!message}
    extra={<button type="button" className="h-8 rounded px-2 font-medium text-blue-800 hover:bg-slate-200"
      onClick={() => setDraft({ left: '', right: '', before: '', after: '', by: '', special: 'auto' })}>Reset to default</button>}>
    <div className="grid gap-4">
      <fieldset>
        <legend className={legend}>Indentation</legend>
        <div className="grid grid-cols-2 gap-x-3 gap-y-2">
          {field('left', 'Indent left', 'in', { 'data-first': true })}
          {field('right', 'Indent right', 'in')}
          <label className="grid gap-1">Special
            <select value={draft.special} onChange={event => {
              const special = event.target.value;
              set({ special, by: special === 'first' || special === 'hanging' ? draft.by || '0.5' : '' });
            }} className="h-8 rounded border border-slate-500 bg-white px-1.5 text-slate-900 focus:border-blue-600 focus:outline-none focus:ring-2 focus:ring-blue-200">
              <option value="auto">Auto</option>
              <option value="none">None</option>
              <option value="first">First line</option>
              <option value="hanging">Hanging</option>
            </select>
          </label>
          <SpinInput label="By (in)" text={draft.by} disabled={!indented} value={indented && by >= 0 ? by : null} max={maxIndent} invalid={badBy}
            onText={text => set({ by: text })} onStep={direction => set({ by: format(Math.min(maxIndent, Math.max(0, stepTo(by || 0, 0.1, direction)))) })} />
        </div>
      </fieldset>
      <fieldset>
        <legend className={legend}>Spacing</legend>
        <div className="grid grid-cols-2 gap-x-3 gap-y-2">
          {field('before', 'Spacing before', 'pt')}
          {field('after', 'Spacing after', 'pt')}
        </div>
      </fieldset>
    </div>
    <p role={message || raised ? 'alert' : undefined} className={'mt-3 min-h-8 ' + (message ? 'text-red-700' : 'text-slate-600')}>
      {message ?? (raised ? `The left indent becomes ${format(values.left)} in, so that the first line stays inside the margin.`
        : 'Auto uses the default of the document.')}
    </p>
  </LayoutDialog>;
}
