import React, { useId, useState } from 'react';
import { ChevronDown, FilePlus, MoveDiagonal2, SeparatorHorizontal, SeparatorVertical } from 'lucide-react';
import Menu from '../Toolbar/Menu';
import { sides } from './pageLayout';
import './pageLayout.css';
import { lineSpacings, marginPresets, papers, sameMargins } from './presets';
import { clean, format, historyKey, LayoutDialog, marginsFit, maxIndent, maxSpacing, minText, NumberField, PageSketch, parse, pick, readCustomMargins,
  SpinInput, stepTo } from './layoutParts';

const blank = { width: 8.5, height: 11, left: 1.2, right: 1.2, top: 1.4, bottom: 1.4 };
const wide = { width: 11, height: 8.5, left: 1.4, right: 1.4, top: 1.2, bottom: 1.2 };
const inches = value => format(value) + '″';
const size = (width, height) => `${format(width)} × ${format(height)} in`;
const near = (a, b) => a != null && Math.abs(a - b) < 0.005;

const fourMargins = m => <span className="grid grid-cols-[4.75rem_4.75rem] tabular-nums">
  {['top', 'bottom', 'left', 'right'].map(side => <span key={side} className="whitespace-nowrap">
    {side[0].toUpperCase() + side.slice(1)}: {inches(m[side])} </span>)}
</span>;

// The largest dimension of each icon is the same, so menu rows line up.
const icon = (page, props) => <PageSketch page={page} pitch={Math.max(page.width, page.height) / 8.5} {...props}
  width={24 * page.width / Math.max(page.width, page.height)} height={24 * page.height / Math.max(page.width, page.height)} />;
const large = (page, props) => <PageSketch page={page} pitch={1.6} width={page.width * 2} height={page.height * 2} {...props} />;

function marginItems(page) {
  const last = readCustomMargins();
  const choices = [
    ...marginPresets,
    { key: 'default', label: 'LaTeX default', ...page.classMargins },
    ...(last ? [{ key: 'last', label: 'Last custom setting', ...last }] : []),
  ];
  const now = choices.find(choice => sameMargins(page, choice));
  return [
    ...choices.map(choice => ({
      key: choice.key, label: choice.label, hint: fourMargins(choice), margins: pick(choice, sides), checked: choice === now,
      disabled: !marginsFit(page, choice), icon: icon({ ...pick(page, ['width', 'height']), ...pick(choice, sides) }),
    })),
    { key: 'line', separator: true },
    { key: 'custom', label: 'Custom margins…', hint: now ? undefined : fourMargins(page), current: !now },
  ];
}

function paperItems(page) {
  const automatic = sameMargins(page, page.classMargins);
  return [
    ...papers.map(({ key, label, width, height }) => {
      const sheet = page.landscape ? { width: height, height: width } : { width, height };
      return { key, label, hint: size(sheet.width, sheet.height), checked: page.paper === key,
        disabled: !automatic && !marginsFit(sheet, page),
        icon: icon({ ...sheet, left: 1, right: 1, top: 1, bottom: 1 }) };
    }),
    { key: 'line', separator: true },
    { key: 'more', label: 'More paper sizes…', hint: page.paper === 'custom' ? size(page.width, page.height) : undefined,
      current: page.paper === 'custom' },
  ];
}

const breaks = [
  { key: 'page', label: 'Page break', hint: 'Continue on the next page', icon: <SeparatorHorizontal size={18} aria-hidden="true" /> },
  { key: 'column', label: 'Column break', hint: 'Continue at the top of the next column', icon: <SeparatorVertical size={18} aria-hidden="true" /> },
  { key: 'clear', label: 'Clear page', hint: 'Print waiting figures, then start a new page (\\clearpage)', icon: <FilePlus size={18} aria-hidden="true" /> },
];

function LargeMenu({ sketch, ...props }) {
  return <Menu {...props} className="texure-layout-menu text-xs font-medium text-slate-700 transition-colors enabled:hover:bg-slate-100 disabled:opacity-50 aria-expanded:bg-slate-200">
    <span aria-hidden="true">{sketch}</span>
    <span className="flex items-center gap-0.5">{props.label} <ChevronDown size={12} aria-hidden="true" /></span>
  </Menu>;
}

function ValueMenu({ shown, caption, ...props }) {
  return <div className="flex items-center justify-between gap-1.5">
    <span className="whitespace-nowrap" aria-hidden="true">{caption}</span>
    <Menu {...props} title={`${props.label}: ${shown || 'not set'}`}
      className="flex h-6 w-24 items-center justify-between rounded border border-slate-500 bg-white pl-1.5 pr-1 text-xs tabular-nums text-slate-900 enabled:hover:bg-slate-100 disabled:opacity-50">
      <span className="truncate">{shown}</span> <ChevronDown size={12} className="shrink-0" aria-hidden="true" />
    </Menu>
  </div>;
}

function firstLineItems(paragraph) {
  const { firstLine } = paragraph ?? {};
  const other = firstLine != null && ![0, 0.5, -0.5].some(n => near(firstLine, n));
  return [
    { key: 'none', label: 'None', hint: 'Every line starts at the left indent', checked: near(firstLine, 0) },
    { key: 'first', label: 'First line', hint: 'First line starts 0.5″ further in', checked: near(firstLine, 0.5) },
    { key: 'hanging', label: 'Hanging', hint: 'Other lines start 0.5″ further in', checked: near(firstLine, -0.5) },
    { key: 'line', separator: true },
    { key: 'options', label: 'Paragraph options…', hint: other ? firstLineText(firstLine) : undefined, current: other },
  ];
}
const firstLineText = value => value == null ? 'Auto' : near(value, 0) ? 'None' : `${value > 0 ? 'First' : 'Hang'} ${inches(Math.abs(value))}`;

function spacingItems(page) {
  const known = lineSpacings.some(n => near(page?.spacing, n));
  return [
    ...lineSpacings.map(n => ({ key: String(n), label: n.toFixed(n === 1.15 ? 2 : 1), spacing: n, checked: near(page?.spacing, n) })),
    { key: 'line', separator: true },
    { key: 'custom', label: 'Custom…', hint: page && !known ? format(page.spacing, 3) : undefined, current: Boolean(page) && !known },
  ];
}

function LineSpacingDialog({ spacing, onSpacing, onClose }) {
  const [text, setText] = useState(format(spacing, 3));
  const value = parse(text, null);
  const valid = value >= 0.5 && value <= 3;
  return <LayoutDialog title="Line spacing" onClose={onClose} valid={valid} onSubmit={() => {
    if (text !== format(spacing, 3)) onSpacing(value);
  }}>
    <SpinInput data-first label="Line spacing (multiple)" text={text} onText={setText} value={valid ? value : null} min={0.5} max={3}
      invalid={!valid} onStep={direction => setText(format(Math.min(3, Math.max(0.5, stepTo(value || 1, 0.05, direction)))))} />
    <p role={valid ? undefined : 'alert'} className={'mt-2 ' + (valid ? 'text-slate-600' : 'text-red-700')}>
      {valid ? 'Applies to the whole document.' : 'Enter a number from 0.5 to 3.'}
    </p>
  </LayoutDialog>;
}

const heading = 'pb-0.5 text-[11px] leading-4 text-slate-600';
const card = 'rounded-md border border-slate-200 bg-white p-1';

export function LayoutTab({ page, paragraph, columns, onPage, onParagraph, onColumns, onBreak, onPageSetup, onParagraphSettings, onHistory }) {
  const reason = useId();
  const [customSpacing, setCustomSpacing] = useState(false);
  const off = { disabled: !page, describedBy: page ? undefined : reason };
  const text = page ? page.width - page.left - page.right : maxIndent + minText;
  const indentLimit = (other, first = 0) => Math.max(0, Math.min(maxIndent, clean(text - minText / 2 - (other ?? 0) - Math.max(0, first ?? 0))));
  const hang = Math.max(0, -(paragraph?.firstLine ?? 0));
  const field = (key, rest) => <NumberField key={key} inline nullable disabled={!paragraph} value={paragraph?.[key] ?? null}
    onChange={(value, gesture) => onParagraph({ [key]: value }, gesture)} {...rest} />;

  return <div className="texure-layout-tab text-xs text-slate-700" onKeyDown={event => historyKey(event, onHistory)}><div className="flex flex-wrap items-stretch gap-1">
    <div role="group" aria-label="Page Setup" className={card + ' texure-layout-setup'}>
      <LargeMenu label="Margins" {...off} items={page ? marginItems(page) : []}
        sketch={large({ ...blank, left: 2, right: 2, top: 2, bottom: 2 }, { guides: true, pitch: 1.8 })}
        onChoose={item => item.margins ? onPage(item.margins) : onPageSetup()} />
      <LargeMenu label="Orientation" {...off} sketch={large(page?.landscape ? wide : blank)}
        items={[[false, 'Portrait', blank], [true, 'Landscape', wide]].map(([landscape, label, sheet]) =>
          ({ key: label, label, landscape, checked: page?.landscape === landscape, icon: icon(sheet) }))}
        onChoose={item => item.landscape !== page.landscape && onPage({ landscape: item.landscape })} />
      <LargeMenu label="Size" {...off} items={page ? paperItems(page) : []}
        sketch={<span className="relative">{large(blank, { pitch: 20 })}<MoveDiagonal2 size={13} className="absolute inset-0 m-auto text-slate-700" /></span>}
        onChoose={item => item.key === 'more' ? onPageSetup() : item.key !== page.paper && onPage({ paper: item.key })} />
      <LargeMenu label="Columns" sketch={large(blank, { columns: Math.min(3, Math.max(2, columns || 1)) })}
        items={['One', 'Two', 'Three'].map((label, i) =>
          ({ key: label, label, count: i + 1, checked: columns === i + 1, icon: icon(blank, { columns: i + 1 }) }))}
        onChoose={item => onColumns(item.count)} />
      <LargeMenu label="Breaks" items={breaks.map(item => ({ ...item, disabled: item.key === 'column' && !(columns > 1) }))} onChoose={item => onBreak(item.key)}
        sketch={<SeparatorHorizontal size={24} strokeWidth={1.5} className="text-slate-600" />} />
    </div>

    <div role="group" aria-label="Paragraph" className={card + ' texure-layout-paragraph'}>
      <div role="group" aria-label="Indent" className="flex flex-col gap-1">
        <div className={heading} aria-hidden="true">Indent (in)</div>
        {field('left', { label: 'Indent left (in)', caption: 'Left', step: 0.1, min: hang, max: Math.max(hang, indentLimit(paragraph?.right, paragraph?.firstLine)) })}
        {field('right', { label: 'Indent right (in)', caption: 'Right', step: 0.1, max: indentLimit(paragraph?.left, paragraph?.firstLine) })}
      </div>
      <div role="group" aria-label="Spacing" className="flex flex-col gap-1">
        <div className={heading} aria-hidden="true">Spacing (pt)</div>
        {field('before', { label: 'Spacing before (pt)', caption: 'Before', unit: 'pt', step: 6, digits: 1, max: maxSpacing })}
        {field('after', { label: 'Spacing after (pt)', caption: 'After', unit: 'pt', step: 6, digits: 1, max: maxSpacing })}
      </div>
      <div role="group" aria-label="Lines" className="flex flex-col gap-1">
        <div className={heading} aria-hidden="true">Lines</div>
        <ValueMenu label="First line" caption="First line" disabled={!paragraph} items={firstLineItems(paragraph)}
          shown={paragraph ? firstLineText(paragraph.firstLine) : ''}
          onChoose={({ key }) => {
            if (key === 'options') onParagraphSettings();
            else if (key === 'none') onParagraph({ firstLine: 0 });
            else if (key === 'first') onParagraph({ firstLine: 0.5 });
            else onParagraph({ firstLine: -0.5, ...((paragraph.left ?? 0) < 0.5 && { left: 0.5 }) });
          }} />
        <ValueMenu label="Line spacing" caption="Spacing" {...off} items={spacingItems(page)} shown={page ? format(page.spacing, 3) : ''}
          onChoose={item => item.spacing ? onPage({ spacing: item.spacing }) : setCustomSpacing(true)} />
      </div>
    </div>
    {!page && <p id={reason} className="w-full px-1 py-0.5 text-slate-700">
      This document sets its layout with custom LaTeX. Edit it in Source.
    </p>}
    {customSpacing && page && <LineSpacingDialog spacing={page.spacing} onSpacing={spacing => onPage({ spacing })} onClose={() => setCustomSpacing(false)} />}
  </div></div>;
}
