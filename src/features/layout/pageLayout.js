import { splitLatexDocument } from '../../lib/latex';
import { customLatexRanges, findCodeSpans } from '../../lib/customLatex';

export const sides = ['left', 'right', 'top', 'bottom'];
const papers = { letterpaper: [8.5, 11], a4paper: [210 / 25.4, 297 / 25.4], legalpaper: [8.5, 14] };
const inch = { in: 1, cm: 1 / 2.54, mm: 1 / 25.4, pt: 1 / 72.27, bp: 1 / 72 };
const metrics = { '10pt': [10, 12, 345], '11pt': [10.95, 13.6, 360], '12pt': [12, 14.5, 390] };
const affected = /\\(?:[a-z]*geometry|restoregeometry|baselinestretch|baselineskip|linespread|setstretch|(?:onehalf|double|single)spacing|(?:text|paper)(?:width|height)|(?:top|oddside|evenside)margin|headheight|headsep|hoffset|voffset|topskip|footskip|twocolumn|input|include|if[a-zA-Z]*|PassOptionsToPackage)\b|\\(?:begin|end)\s*\{(?:spacing|singlespace|onehalfspace|doublespace)\}/i;
// An external style file can replace the class page dimensions without a literal declaration here.
const knownPackages = new Set(('geometry graphicx graphics xcolor color hyperref url amsmath amssymb amsfonts amsthm mathtools ' +
  'babel inputenc fontenc textcomp listings minted ragged2e multicol tikz siunitx booktabs array enumitem float').split(' '));
const knownDeclaration = /^\\(?:newcommand|renewcommand|providecommand|DeclareMathOperator|title|author|date|pagestyle|hypersetup|definecolor|lstset|lstdefinelanguage|lstalias|setlength|newlength)\b/;
const decimal = /^\d*\.?\d+$/;
const dimension = /^(margin|hmargin|vmargin|left|right|top|bottom)\s*=\s*((?:\d+(?:\.\d*)?|\.\d+)(?:in|cm|mm|bp|pt))$/;
const opposite = { left: 'right', right: 'left', top: 'bottom', bottom: 'top' };
const round = n => Number(n.toFixed(6));

export function marginLimit(model, side) {
  const size = side === 'left' || side === 'right' ? model.width : model.height;
  return Math.floor((size - model[opposite[side]] - 1) * 100) / 100;
}

function parseGeometry(model, options, start) {
  let offset = start;
  for (const part of (options || '').split(',')) {
    const opt = part.trim();
    if (Object.hasOwn(papers, opt)) model.paper = opt;
    else if (opt) {
      const m = dimension.exec(opt);
      if (!m) return false;
      const [, key, len] = m;
      const value = parseFloat(len) * inch[len.slice(-2)];
      const applied = key === 'margin' ? sides : key === 'hmargin' ? sides.slice(0, 2) : key === 'vmargin' ? sides.slice(2) : [key];
      for (const side of applied) {
        model[side] = value;
        const pos = offset + part.indexOf(len);
        model.explicitMargins.add(side);
        model.ranges[side] = side === key ? [pos, pos + len.length] : null;
      }
    }
    offset += part.length + 1;
  }
  return true;
}

function defaultMargins(model) {
  const { width, height, font, baseline, textWidth } = model;
  if (model.geometry) {
    // Geometry uses 70% of each dimension, dividing the remaining space 1:1 horizontally and 2:3 vertically.
    for (const [first, second, size, share] of [['left', 'right', width, 0.5], ['top', 'bottom', height, 0.4]]) {
      const spare = size * 0.3;
      model[first] ??= model[second] == null ? spare * share : spare - model[second];
      model[second] ??= spare - model[first];
    }
  } else {
    // Standard one-column article/report class lengths (size10, size11 and size12.clo), in TeX points.
    const textHeight = Math.floor((height - 3.5) * 72.27 / baseline) * baseline + Math.round(font);
    model.left = 1 + Math.trunc((width * 72.27 - textWidth) / 2 - 72.27) / 72.27;
    model.right = width - textWidth / 72.27 - model.left;
    model.top = 1 + (37 + Math.trunc(((height - 2) * 72.27 - 67 - textHeight) / 2)) / 72.27;
    model.bottom = height - model.top - textHeight / 72.27;
  }
  for (const side of sides) model[side] = round(model[side]);
}

// Inspect only literal, top-level declarations. Template-defined or conflicting layouts remain source-editable.
export function readPageLayout(source) {
  const { preamble, body } = splitLatexDocument(source);
  const begin = preamble.length - '\\begin{document}'.length;
  if (begin < 0) return null;
  const before = preamble.slice(0, begin);
  const active = before.replace(/\\[\s\S]|%[^\r\n]*/g, raw => raw.startsWith('%') ? ' '.repeat(raw.length) : raw);
  const model = { paper: 'letterpaper', size: '10pt', spacing: 1, geometry: false, ranges: {}, explicitMargins: new Set(), begin };
  let foundClass = false;
  let last = 0;
  for (const [from, to] of customLatexRanges(before)) {
    if (active.slice(last, from).trim()) return null;
    const raw = active.slice(from, to);
    last = to;
    const cmd = /^\\(documentclass|usepackage|RequirePackage)\s*(?:\[([^\]]*)\]\s*)?\{([^{}]+)\}$/.exec(raw);
    if (cmd) {
      const [, name, options, arg] = cmd;
      if (name === 'documentclass') {
        if (foundClass || !['article', 'report'].includes(arg.trim())) return null;
        foundClass = true;
        for (const item of (options || '').split(',').map(s => s.trim()).filter(Boolean)) {
          if (Object.hasOwn(papers, item)) model.paper = item;
          else if (Object.hasOwn(metrics, item)) model.size = item;
          else if (!['oneside', 'onecolumn', 'final', 'draft', 'titlepage', 'notitlepage', 'fleqn', 'leqno'].includes(item)) return null;
        }
      } else {
        const packages = arg.split(',').map(s => s.trim());
        if (packages.some(p => !knownPackages.has(p)) || (packages.length > 1 && options && packages.includes('geometry'))) return null;
        if (packages.includes('geometry')) {
          if (model.geometry || !parseGeometry(model, options, from + raw.indexOf('[') + 1)) return null;
          model.geometry = true;
        }
      }
    } else if (/^\\geometry\s*\{/.test(raw)) {
      const open = raw.indexOf('{');
      if (!model.geometry || !raw.endsWith('}') || !parseGeometry(model, raw.slice(open + 1, -1), from + open + 1)) return null;
    } else if (/^\\linespread\s*\{/.test(raw)) {
      const value = raw.slice(raw.indexOf('{') + 1, -1).trim();
      if (!raw.endsWith('}') || !decimal.test(value) || !(+value >= 0.5 && +value <= 3)) return null;
      const pos = from + raw.indexOf(value);
      model.spacing = Number(value);
      model.ranges.spacing = [pos, pos + value.length];
    } else if (!knownDeclaration.test(raw) || affected.test(raw)) return null;
  }
  if (!foundClass || active.slice(last).trim()) return null;
  if (affected.test(body)) {
    let pos = 0;
    for (const [from, to] of findCodeSpans(body)) {
      if (affected.test(body.slice(pos, from))) return null;
      pos = to;
    }
    if (affected.test(body.slice(pos))) return null;
  }
  [model.width, model.height] = papers[model.paper];
  [model.font, model.baseline, model.textWidth] = metrics[model.size];
  defaultMargins(model);
  if (sides.some(side => model[side] < 0 || model[side] > marginLimit(model, side) + 0.01)) return null;
  return model;
}

export function pageLayoutEdit(source, model, field, value) {
  if (!model || !Number.isFinite(value) || value === model[field]) return null;
  const spacing = field === 'spacing';
  if (spacing ? value < 0.5 || value > 3 : !sides.includes(field) || value < 0 || value > marginLimit(model, field)) return null;
  const range = model.ranges[field];
  const len = round(value) + (spacing ? '' : 'in');
  // With a computed opposite margin, changing just one length would move both margins.
  if (range && (spacing || model.explicitMargins.has(opposite[field]))) {
    return { start: range[0], end: range[1], text: len };
  }
  const eol = source.match(/\r\n|\r|\n/)?.[0] ?? '\n';
  let lines;
  if (spacing) lines = [`\\linespread{${len}}`];
  else {
    const options = sides.map(side => `${side}=${round(side === field ? value : model[side])}in`).join(',');
    lines = model.geometry ? [`\\geometry{${options}}`] : ['\\usepackage{geometry}', `\\geometry{${options}}`];
  }
  return { start: model.begin, end: model.begin, text: lines.join(eol) + eol };
}
