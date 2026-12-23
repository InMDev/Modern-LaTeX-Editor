import React, { useId, useState } from 'react';
import { sides } from './pageLayout';
import { papers } from './presets';
import { clean, format, LayoutDialog, marginsFit, minText, PageSketch, parse, pick, rotateMargins, saveCustomMargins, SpinInput, stepTo } from './layoutParts';

const largest = 100;
const portrait = { width: 8.5, height: 11, left: 1.2, right: 1.2, top: 1.4, bottom: 1.4 };
const landscape = { width: 11, height: 8.5, left: 1.4, right: 1.4, top: 1.2, bottom: 1.2 };

function problem(sheet) {
  if (sides.some(side => !(sheet[side] >= 0))) return 'Enter each margin in inches, 0 or more. You can also type a unit, as in 2 cm.';
  if (!(sheet.width >= minText && sheet.width <= largest && sheet.height >= minText && sheet.height <= largest)) {
    return `Enter a paper width and height from ${minText} to ${largest} in.`;
  }
  if (marginsFit(sheet, sheet)) return null;
  const across = !marginsFit(sheet, { ...sheet, top: 0, bottom: 0 });
  return `The ${across ? 'left and right' : 'top and bottom'} margins leave less than ${minText} in for text. Make them smaller or choose larger paper.`;
}

function Choice({ name, label, checked, onChange, children }) {
  return <label className="flex flex-1 cursor-pointer flex-col items-center gap-1.5 rounded-md border border-slate-300 px-2 py-2 font-medium hover:bg-slate-50 has-[:checked]:border-blue-700 has-[:checked]:bg-blue-50 has-[:checked]:text-blue-900 has-[:focus-visible]:outline has-[:focus-visible]:outline-2 has-[:focus-visible]:outline-offset-1 has-[:focus-visible]:outline-blue-600">
    <input type="radio" name={name} checked={checked} onChange={onChange} className="sr-only" />
    <span className="flex h-7 items-center">{children}</span>
    {label}
  </label>;
}

export function PageSetupDialog({ page, onPage, onClose }) {
  const name = useId();
  const error = useId();
  // Text, so half-typed numbers survive. A field left alone keeps the exact number behind its rounded text.
  const [draft, setDraft] = useState(() => ({
    ...Object.fromEntries([...sides, 'width', 'height'].map(key => [key, format(page[key])])),
    paper: page.paper, landscape: page.landscape,
  }));
  const set = patch => setDraft(old => ({ ...old, ...patch }));
  const number = key => draft[key] === format(page[key]) ? page[key] : clean(parse(draft[key]));
  const known = papers.find(paper => paper.key === draft.paper);
  const sheet = {
    ...Object.fromEntries(sides.map(side => [side, number(side)])),
    ...(known ? pick(draft.landscape ? { width: known.height, height: known.width } : known, ['width', 'height'])
      : { width: number('width'), height: number('height') }),
  };
  const message = problem(sheet);

  const choosePaper = key => {
    const paper = papers.find(item => item.key === key);
    if (!paper) return set({ paper: 'custom' });
    const [width, height] = draft.landscape ? [paper.height, paper.width] : [paper.width, paper.height];
    set({ paper: key, width: format(width), height: format(height) });
  };
  const turn = to => {
    if (to !== draft.landscape) set({ landscape: to, width: draft.height, height: draft.width, ...rotateMargins(draft, to) });
  };
  const resize = (key, text) => {
    const next = { ...draft, [key]: text };
    const [width, height] = [parse(next.width), parse(next.height)];
    set({ [key]: text, paper: 'custom', ...(width > 0 && height > 0 && width !== height && { landscape: width > height }) });
  };

  const apply = () => {
    const patch = {};
    for (const side of sides) if (sheet[side] !== page[side]) patch[side] = sheet[side];
    if (Object.keys(patch).length) saveCustomMargins(pick(sheet, sides));
    if (!known) {
      if (page.paper !== 'custom' || sheet.width !== page.width || sheet.height !== page.height) {
        Object.assign(patch, { paper: 'custom', width: sheet.width, height: sheet.height });
      }
    } else {
      if (draft.paper !== page.paper) patch.paper = draft.paper;
      if (draft.landscape !== page.landscape) patch.landscape = draft.landscape;
    }
    if (Object.keys(patch).length) onPage(patch);
  };

  const field = (key, label, onText, rest) => {
    const value = sheet[key];
    const limit = key === 'width' || key === 'height' ? largest
      : Math.max(0, (key === 'left' || key === 'right' ? sheet.width - sheet.left - sheet.right : sheet.height - sheet.top - sheet.bottom) + value - minText);
    return <SpinInput key={key} label={label} text={draft[key]} onText={onText} value={Number.isFinite(value) ? value : null}
      max={Number.isFinite(limit) ? clean(limit) : undefined} invalid={!(value >= 0) || value > limit + 0.005} aria-describedby={message ? error : undefined}
      onStep={direction => onText(format(Math.max(0, stepTo(value || 0, 0.1, direction))))} {...rest} />;
  };
  const legend = 'mb-1.5 font-semibold text-slate-800';

  return <LayoutDialog title="Page Setup" wide onClose={onClose} onSubmit={apply} valid={!message}>
    <div className="grid gap-x-6 gap-y-4 sm:grid-cols-[1fr_12rem]">
      <div className="grid content-start gap-4">
        <fieldset>
          <legend className={legend}>Margins</legend>
          <div className="grid grid-cols-2 gap-x-3 gap-y-2">
            {['top', 'bottom', 'left', 'right'].map(side =>
              field(side, `${side[0].toUpperCase()}${side.slice(1)} margin (in)`, text => set({ [side]: text }), side === 'top' && { 'data-first': true }))}
          </div>
        </fieldset>
        <fieldset>
          <legend className={legend}>Orientation</legend>
          <div className="flex gap-3">
            <Choice name={name} label="Portrait" checked={!draft.landscape} onChange={() => turn(false)}>
              <PageSketch page={portrait} pitch={1.8} height={26} width={20} aria-hidden="true" />
            </Choice>
            <Choice name={name} label="Landscape" checked={draft.landscape} onChange={() => turn(true)}>
              <PageSketch page={landscape} pitch={1.8} height={20} width={26} aria-hidden="true" />
            </Choice>
          </div>
        </fieldset>
        <fieldset>
          <legend className={legend}>Paper</legend>
          <div className="grid grid-cols-2 gap-x-3 gap-y-2">
            <label className="col-span-2 grid gap-1">Paper size
              <select value={draft.paper} onChange={event => choosePaper(event.target.value)}
                className="h-8 rounded border border-slate-500 bg-white px-1.5 text-slate-900 focus:border-blue-600 focus:outline-none focus:ring-2 focus:ring-blue-200">
                {papers.map(paper => <option key={paper.key} value={paper.key}>{paper.label} ({format(paper.width)} × {format(paper.height)} in)</option>)}
                <option value="custom">Custom size</option>
              </select>
            </label>
            {field('width', 'Width (in)', text => resize('width', text))}
            {field('height', 'Height (in)', text => resize('height', text))}
          </div>
        </fieldset>
      </div>
      <div className="flex min-h-40 flex-col items-center justify-center gap-2 rounded-md bg-slate-100 p-4 sm:min-h-0">
        <Preview sheet={sheet} columns={page.columns} />
      </div>
    </div>
    <p id={error} role="alert" className="mt-3 min-h-4 text-red-700">{message}</p>
  </LayoutDialog>;
}

function Preview({ sheet, columns }) {
  const { width, height } = sheet;
  if (!(width >= minText && width <= largest && height >= minText && height <= largest)) return <span className="text-slate-600">No preview</span>;
  const scale = Math.min(150 / width, 190 / height);
  const drawn = Object.fromEntries(Object.entries(sheet).map(([key, value]) => [key, value || 0]));
  return <>
    <PageSketch page={drawn} columns={columns} pitch={6 / scale} guides stroke="#94a3b8" width={width * scale} height={height * scale}
      role="img" aria-label="Page preview" className="drop-shadow" />
    <span className="tabular-nums text-slate-600">{format(width)} × {format(height)} in</span>
  </>;
}
