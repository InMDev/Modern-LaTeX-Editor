import { splitLatexDocument } from '../../lib/latex';
import { customLatexRanges, findCodeSpans } from '../../lib/customLatex';
import { papers, sameMargins } from './presets';

export const sides = ['left', 'right', 'top', 'bottom'];
const opposite = { left: 'right', right: 'left', top: 'bottom', bottom: 'top' };
// size10, size11 and size12.clo: font, baseline and text width in points, then what setspace uses at that size.
const metrics = {
  '10pt': { font: 10, baseline: 12, textWidth: 345, onehalfspacing: 1.25, doublespacing: 1.667 },
  '11pt': { font: 10.95, baseline: 13.6, textWidth: 360, onehalfspacing: 1.213, doublespacing: 1.618 },
  '12pt': { font: 12, baseline: 14.5, textWidth: 390, onehalfspacing: 1.241, doublespacing: 1.655 },
};
const paperSizes = new Map(papers.map(({ key, width, height }) => [key, [width, height]]));
// article and report run their options in the order they declare them, whatever the order in the list. They have no A3.
const classPapers = ['a4paper', 'a5paper', 'b5paper', 'letterpaper', 'legalpaper', 'executivepaper'];
const words = text => new Set(text.split(/\s+/));
const neutralClassOptions = words('oneside onecolumn twocolumn landscape portrait final draft titlepage notitlepage fleqn leqno ' +
  'openbib openany openright dvipsnames svgnames x11names table ' +
  'english american british USenglish UKenglish german ngerman french spanish italian portuguese dutch');
// Only packages that keep the page dimensions and line spacing: any other style file can replace them without a trace here.
const knownPackages = words(`geometry setspace graphicx graphics xcolor color hyperref url xurl amsmath amssymb amsfonts amsthm mathtools
  babel inputenc fontenc textcomp listings minted ragged2e multicol tikz siunitx booktabs array enumitem float
  natbib biblatex cite cleveref microtype caption subcaption subfig csquotes tabularx tabulary longtable multirow makecell
  threeparttable colortbl dcolumn hhline wrapfig rotating adjustbox epsfig epstopdf placeins afterpage flafter
  algorithm2e algorithm algorithmic algorithmicx algpseudocode lipsum blindtext lmodern times mathptmx mathpazo palatino helvet
  courier charter tgpagella tgtermes tgheros cmap pgf pgfplots tikz-cd circuitikz tcolorbox mdframed framed
  fancyhdr lastpage titlesec tocbibind appendix authblk footmisc lineno indentfirst parskip lettrine enumerate paralist
  soul ulem xspace calc ifthen etoolbox xparse comment verbatim fancyvrb alltt todonotes glossaries acronym makeidx
  bookmark nameref varioref doi subfiles import bm bbm dsfont mathrsfs euscript eucal latexsym stmaryrd wasysym marvosym pifont
  eurosym gensymb nicefrac units xfrac cancel braket slashed thmtools empheq physics mhchem`);
const knownSwitches = words(`makeindex makeglossaries makenomenclature allowdisplaybreaks sloppy fussy frenchspacing raggedbottom
  flushbottom swapnumbers linenumbers DontPrintSemicolon LinesNumbered SetAlgoLined SetAlgoNoLine SetAlgoVlined`);
const knownDeclarations = words(`newcommand renewcommand providecommand DeclareRobustCommand def newenvironment renewenvironment
  NewDocumentCommand RenewDocumentCommand ProvideDocumentCommand DeclareDocumentCommand NewDocumentEnvironment
  DeclareMathOperator DeclarePairedDelimiter DeclarePairedDelimiterX newtheorem theoremstyle newtheoremstyle declaretheorem
  numberwithin counterwithin counterwithout setcounter addtocounter newcounter setlength addtolength settowidth newlength newsavebox
  title author affil date pagestyle pagenumbering hypersetup urlstyle hyphenation includeonly
  definecolor colorlet providecolor lstset lstdefinelanguage lstdefinestyle lstalias lstnewenvironment
  usemintedstyle setminted setmintedinline newminted newmintinline newmintedfile
  bibliographystyle setcitestyle citestyle bibpunct addbibresource ExecuteBibliographyOptions DeclareFieldFormat
  graphicspath DeclareGraphicsExtensions captionsetup DeclareCaptionFont DeclareCaptionFormat DeclareCaptionLabelFormat
  floatstyle restylefloat newfloat floatname newcolumntype usetikzlibrary tikzset usepgfplotslibrary pgfplotsset sisetup DeclareSIUnit
  fancyhf fancyhead fancyfoot fancypagestyle lhead chead rhead lfoot cfoot rfoot titleformat titlespacing titlelabel
  crefname Crefname crefformat Crefformat creflabelformat crefrangeformat setlist newlist setenumerate setitemize
  newglossaryentry newacronym setacronymstyle SetKwInput SetKwInOut SetKwProg SetKwFunction SetKwData SetKwComment SetKw RestyleAlgo
  algnewcommand algrenewcommand sethlcolor setulcolor setstcolor setuptodonotes tcbset tcbuselibrary newtcolorbox newtcbox
  mdfsetup mdfdefinestyle newmdenv`);

const pageLength = String.raw`\\(?:(?:text|paper|page|pdfpage)(?:width|height)|(?:top|oddside|evenside)margin|headheight|headsep|` +
  String.raw`[hv]offset|pdf[hv]origin|[hv]size|topskip|(?:normal)?baselineskip)\b`;
// Reading a page length, as in width=0.8\textwidth, is harmless. Assigning one is not.
const layoutChange = new RegExp([
  String.raw`\\(?:[a-z]*geometry|baselinestretch|linespread|setstretch|(?:onehalf|double|single)spacing|onecolumn|twocolumn)\b`,
  String.raw`\\(?:begin|end)\s*\{(?:spacing|singlespace\*?|onehalfspace|doublespace)\}`,
  String.raw`\\(?:setlength|addtolength|setto(?:width|height|depth)|advance|multiply|divide)\s*\{?\s*` + pageLength,
  pageLength + String.raw`\s*=`,
  String.raw`(?:^|[\r\n}])[ \t]*` + pageLength + String.raw`\s*-?[\d.]`,
].join('|'));
const preambleLock = /\\(?:input|include|subfile|usepackage|RequirePackage|PassOptionsToPackage|AtBeginDocument)\b|^\\(?:def|[A-Za-z]*[cC]ommand)\*?\s*\{?\s*\\normalsize\b/;

const inch = { in: 1, cm: 1 / 2.54, mm: 1 / 25.4, pt: 1 / 72.27, bp: 1 / 72 };
const geometryLength = /^([a-z]+)\s*=\s*((?:\d+(?:\.\d*)?|\.\d+)(in|cm|mm|bp|pt))$/;
const covers = {
  margin: sides, hmargin: ['left', 'right'], vmargin: ['top', 'bottom'],
  left: ['left'], right: ['right'], top: ['top'], bottom: ['bottom'],
  lmargin: ['left'], rmargin: ['right'], tmargin: ['top'], bmargin: ['bottom'],
};
// Without includehead or includefoot, these leave the text area alone.
const neutralGeometry = words('marginparwidth marginparsep headheight headsep footskip nohead nofoot noheadfoot nomarginpar showframe verbose');
const decimal = /^\d*\.?\d+$/;

const round = n => Number(n.toFixed(6));
const same = (a, b) => Math.abs(a - b) < 1e-5;
const inches = n => round(n) + 'in';
// The text area needs an inch, and PDF pages end at 200 inches.
const printable = size => size >= 1 && size <= 200;

export function marginLimit(page, side) {
  const size = side === 'left' || side === 'right' ? page.width : page.height;
  return Math.floor((size - page[opposite[side]] - 1) * 100 + 1e-6) / 100;
}

// Whether body text, for example an included chapter, switches the layout that the preamble set up.
export function changesPageLayout(text) {
  let clean = '';
  let from = 0;
  for (const [start, end] of findCodeSpans(text)) {
    clean += text.slice(from, start) + ' ';
    from = end;
  }
  return layoutChange.test(clean + text.slice(from));
}

// Standard one-sided article/report class lengths, in TeX points. The class rounds down to whole points.
function classMargins({ width, height, size, columns }) {
  const { font, baseline, textWidth } = metrics[size];
  const text = Math.trunc(Math.min((width - 2) * 72.27, columns * textWidth));
  const textHeight = Math.trunc((height - 3.5) * 72.27 / baseline) * baseline + Math.round(font);
  const left = 1 + Math.trunc((width * 72.27 - text) / 2 - 72.27) / 72.27;
  const top = 1 + (37 + Math.trunc(((height - 2) * 72.27 - 67 - textHeight) / 2)) / 72.27;
  return { left: round(left), right: round(width - text / 72.27 - left), top: round(top), bottom: round(height - top - textHeight / 72.27) };
}

// The non-empty options between two offsets, each with its own offsets.
function readOptions(active, start, end) {
  const items = [];
  for (const part of active.slice(start, end).split(',')) {
    const text = part.trim();
    const at = start + part.indexOf(text);
    if (text) items.push({ text, start: at, end: at + text.length });
    start += part.length + 1;
  }
  return items;
}

function readGeometryOption(option) {
  const name = option.text.replace(/^paper(?:name)?\s*=\s*/, '');
  if (paperSizes.has(name)) return { ...option, key: 'paper', value: name };
  if (name === 'landscape' || name === 'portrait' || neutralGeometry.has(name)) return { ...option, key: name };
  const [, key, length, unit] = geometryLength.exec(option.text) ?? [];
  if (!key || !(Object.hasOwn(covers, key) || neutralGeometry.has(key) || key === 'paperwidth' || key === 'paperheight')) return null;
  return { ...option, key, value: parseFloat(length) * inch[unit], valueStart: option.end - length.length };
}

// `set` maps each setting to the option that decides it. geometry replays the class options before its own.
function resolvePage(model, classOptions, geometryOptions) {
  const chosen = new Set(classOptions.map(option => option.text));
  model.paper = classPapers.filter(key => chosen.has(key)).at(-1) ?? 'letterpaper';
  let [width, height] = paperSizes.get(model.paper);
  if (chosen.has('landscape')) [width, height] = [height, width];
  const set = model.set = {};
  let landscape = false;
  let swap = false;
  const apply = option => {
    const { key, value } = option;
    if (key === 'paper') {
      [width, height] = paperSizes.get(value);
      swap = landscape;
      model.paper = value;
      set.paper = option;
      delete set.paperwidth;
      delete set.paperheight;
    } else if (key === 'landscape' || key === 'portrait') {
      if (landscape !== (key === 'landscape')) {
        landscape = !landscape;
        swap = !swap;
      }
      set.orientation = option;
    } else if (key === 'paperwidth' || key === 'paperheight') {
      if (key === 'paperwidth') width = value;
      else height = value;
      model.paper = 'custom';
      set[key] = option;
    } else for (const side of covers[key] ?? []) {
      model[side] = round(value);
      set[side] = option;
    }
  };
  if (model.geometry) {
    const printed = [width, height];
    for (const option of classOptions) {
      const known = readGeometryOption(option);
      if (known) apply({ ...known, inClass: true });
    }
    // With no paper named, geometry takes over the page as the class has already turned it.
    if (!set.paper) {
      [width, height] = printed;
      swap = false;
    }
    geometryOptions.forEach(apply);
    if (swap) [width, height] = [height, width];
  }
  Object.assign(model, { width, height, swap, landscape: width > height });
  model.classMargins = classMargins(model);
  if (!model.geometry) Object.assign(model, model.classMargins);
  else {
    // geometry keeps 30% of each dimension free, divided 1:1 horizontally and 2:3 vertically.
    // When only the top or only the bottom is given, the other one gets the smaller share.
    model.left ??= round(width * 0.15);
    model.right ??= round(width * 0.15);
    model.bottom ??= round(height * (model.top === undefined ? 0.18 : 0.12));
    model.top ??= round(height * 0.12);
  }
}

// Inspect only literal, top-level declarations. Template-defined or conflicting layouts remain source-editable.
function readPreamble(head) {
  const blank = raw => ' '.repeat(raw.length);
  const active = head.replace(/\\[\s\S]|%[^\r\n]*/g, raw => raw.startsWith('%') ? blank(raw) : raw)
    // The scanner reads this unbraced form as visual indentation.
    .replace(/\\(?:setlength|addtolength)\s*\\parindent\s*\{[^{}]*\}/g, blank);
  const model = { size: '10pt', columns: 1, spacing: 1, geometry: false, setspace: false };
  const geometryOptions = [];
  let last = 0;
  let bare = -1;
  for (const [from, to] of customLatexRanges(active)) {
    if (active.slice(last, from).trim()) return null;
    last = to;
    // \newcommand\name{...}: the scanner returns the name, with its arguments, as a second command.
    const raw = active.slice(bare < 0 ? from : bare, to);
    if (bare >= 0) {
      if (layoutChange.test(raw) || preambleLock.test(raw)) return null;
      bare = -1;
      continue;
    }
    const [, name, options, arg] = /^\\(documentclass|usepackage|RequirePackage)\s*(?:\[([^\]]*)\]\s*)?\{([^{}]+)\}$/.exec(raw) ?? [];
    const optionStart = from + raw.indexOf('[') + 1;
    const list = options !== undefined && { start: optionStart, end: optionStart + options.length };
    if (list) list.items = readOptions(active, list.start, list.end);
    if (name === 'documentclass') {
      if (model.classEnd || !['article', 'report'].includes(arg.trim())) return null;
      const chosen = list ? list.items.map(option => option.text) : [];
      if (chosen.some(key => !paperSizes.has(key) && !Object.hasOwn(metrics, key) && !neutralClassOptions.has(key))) return null;
      // The class and geometry resolve a repeated or contradictory pair differently.
      if ([['onecolumn', 'twocolumn'], ['portrait', 'landscape']].some(pair => chosen.filter(key => pair.includes(key)).length > 1)) return null;
      model.classEnd = from + '\\documentclass'.length;
      model.classList = list;
      model.size = Object.keys(metrics).filter(key => chosen.includes(key)).at(-1) ?? '10pt';
      if (chosen.includes('twocolumn')) model.columns = 2;
    } else if (!model.classEnd) {
      return null;
    } else if (name) {
      const packages = arg.split(',').map(s => s.trim());
      if (packages.some(p => !knownPackages.has(p))) return null;
      if (packages.length > 1 && options && (packages.includes('geometry') || packages.includes('setspace'))) return null;
      if (packages.includes('geometry')) {
        if (model.geometry) return null;
        model.geometry = true;
        if (list && !addGeometry(list)) return null;
      }
      if (packages.includes('setspace')) {
        model.setspace = true;
        for (const { text } of list ? list.items : []) {
          if (text !== 'nodisplayskipstretch' && !readSpacing(text)) return null;
        }
      }
    } else if (/^\\geometry\s*\{/.test(raw)) {
      const start = from + raw.indexOf('{') + 1;
      if (!model.geometry || !raw.endsWith('}') || !addGeometry({ start, end: to - 1, items: readOptions(active, start, to - 1) })) return null;
    } else if (/^\\(?:linespread|setstretch)\s*\{/.test(raw)) {
      const value = raw.slice(raw.indexOf('{') + 1, -1).trim();
      if (!raw.endsWith('}') || !decimal.test(value) || !(+value >= 0.5 && +value <= 3)) return null;
      if (raw.startsWith('\\setstretch')) {
        if (!model.setspace) return null;
      } else model.linespread = true;
      const start = from + raw.indexOf(value, raw.indexOf('{'));
      model.spacing = Number(value);
      model.spacingAt = { start, end: start + value.length };
    } else if (model.setspace && readSpacing(raw.slice(1))) {
      model.spacingAt = { start: from, end: to, command: true };
    } else {
      const command = /^\\([A-Za-z]+)/.exec(raw)?.[1];
      if (knownSwitches.has(command)) continue;
      if (!knownDeclarations.has(command) || layoutChange.test(raw) || preambleLock.test(raw)) return null;
      if (/^\\[A-Za-z]+\*?$/.test(raw)) bare = from;
    }
  }
  if (!model.classEnd || bare >= 0 || active.slice(last).trim() || (model.setspace && model.linespread)) return null;
  resolvePage(model, model.classList ? model.classList.items : [], geometryOptions);
  return model;

  function addGeometry(list) {
    const read = list.items.map(readGeometryOption);
    if (read.includes(null)) return false;
    geometryOptions.push(...read);
    model.geometryList = list;
    return true;
  }
  function readSpacing(command) {
    const value = command === 'singlespacing' ? 1 : /^(?:onehalf|double)spacing$/.test(command) && metrics[model.size][command];
    if (value) model.spacing = value;
    return value;
  }
}

export function readPageLayout(source) {
  const { preamble, body } = splitLatexDocument(source);
  const begin = preamble.length - '\\begin{document}'.length;
  const model = begin >= 0 && readPreamble(preamble.slice(0, begin));
  if (!model || !printable(model.width) || !printable(model.height)) return null;
  if (sides.some(side => model[side] < 0 || model[side] > marginLimit(model, side) + 0.01)) return null;
  if (changesPageLayout(body)) return null;
  const { paper, landscape, width, height, left, right, top, bottom, spacing, columns, classMargins, size } = model;
  const { font, baseline } = metrics[size];
  return { paper, landscape, width, height, left, right, top, bottom, spacing, columns, classMargins, font, baseline, begin };
}

// Whether two sources set up the page alike. One that cannot be read is like no other.
export function samePageLayout(a, b) {
  const [one, other] = [readPageLayout(a), readPageLayout(b)];
  return Boolean(one && other) && one.font === other.font && [...sides, 'width', 'height', 'columns', 'spacing'].every(key => same(one[key], other[key]));
}

const patchNumbers = new Set([...sides, 'spacing', 'columns', 'width', 'height']);

// The page after the patch, or null when the patch is invalid. `standard`: the margins were those of the class.
function patchedPage(page, patch, standard) {
  const { paper } = patch;
  const next = { ...page, ...patch };
  const known = ([key, value]) => patchNumbers.has(key) ? Number.isFinite(value) : key === 'paper' || key === 'landscape';
  if (!Object.entries(patch).every(known) || typeof next.landscape !== 'boolean' ||
    next.spacing < 0.5 || next.spacing > 3 || ![1, 2].includes(next.columns)) return null;
  if (paper === 'custom') {
    if (!printable(patch.width) || !printable(patch.height)) return null;
    next.landscape = next.width > next.height;
  } else {
    if ('width' in patch || 'height' in patch || ('paper' in patch && !paperSizes.has(paper))) return null;
    let [width, height] = paper ? paperSizes.get(paper) : [page.width, page.height];
    if (next.landscape !== (paper ? false : page.landscape)) [width, height] = [height, width];
    // A square page has no other orientation.
    Object.assign(next, { width, height, landscape: width > height });
    if (next.landscape !== page.landscape) {
      // The margins turn with the sheet, as in Word.
      const { left, right, top, bottom } = page;
      const turned = next.landscape ? { left: bottom, right: top, top: left, bottom: right } : { left: top, right: bottom, top: right, bottom: left };
      for (const side of sides) next[side] = patch[side] ?? turned[side];
    }
  }
  const resized = 'paper' in patch || 'landscape' in patch;
  // Margins that nobody chose follow the class to the new sheet.
  if (resized && standard && !sides.some(side => side in patch)) Object.assign(next, classMargins(next));
  for (const side of sides) {
    const limit = marginLimit(next, side);
    if (resized && !(side in patch) && next[side] > limit + 0.01) next[side] = Math.max(0, limit);
  }
  return sides.some(side => side in patch && !(next[side] >= 0 && next[side] <= marginLimit(next, side))) ? null : next;
}

// Each step rewrites one option and reads the preamble again, so later steps see what the earlier ones really did.
export function pageLayoutEdit(source, page, patch) {
  if (!page || !patch) return null;
  let head = source.slice(0, page.begin);
  let now = readPreamble(head);
  if (!now) return null;
  const eol = source.match(/\r\n|\r|\n/)?.[0] ?? '\n';
  let start = Infinity;
  let tail = Infinity;
  const splice = (from, to, text) => {
    start = Math.min(start, from);
    tail = Math.min(tail, head.length - to);
    head = head.slice(0, from) + text + head.slice(to);
    now = readPreamble(head);
  };
  const replace = (option, text) => splice(option.start, option.end, text);
  const addLine = text => splice(head.length, head.length, text + eol);
  const append = (list, text) => {
    const last = list.items.at(-1);
    if (last) splice(last.end, last.end, ',' + text);
    else splice(list.start, list.start, text);
  };
  // Paper options go first by convention. Margins must follow a general margin=... to override it.
  const addGeometry = (text, first) => {
    const list = now.geometryList;
    if (!list) addLine(`\\geometry{${text}}`);
    else if (first && list.items.length) splice(list.items[0].start, list.items[0].start, text + ',');
    else append(list, text);
  };
  // Never leaves a blank line, which would end the paragraph inside \documentclass[...].
  const dropClassOption = (key, otherwise) => {
    const { start: open, end: close, items } = now.classList;
    const option = items.find(({ text }) => text === key);
    const after = /^\s*,\s*/.exec(head.slice(option.end, close));
    const before = /,\s*$/.exec(head.slice(open, option.start));
    if (head.slice(open, close).trim() === key) splice(open - 1, close + 1, '');
    else if (after) splice(option.start, option.end + after[0].length, '');
    else if (before) splice(option.start - before[0].length, option.end, '');
    else replace(option, otherwise);
  };

  const standard = sameMargins(now, now.classMargins);
  if (patch.columns === 2 && now.columns === 1) {
    const single = now.classList && now.classList.items.find(({ text }) => text === 'onecolumn');
    if (single) replace(single, 'twocolumn');
    else if (now.classList) append(now.classList, 'twocolumn');
    else splice(now.classEnd, now.classEnd, '[twocolumn]');
  }
  if (patch.columns === 1 && now.columns === 2) dropClassOption('twocolumn', 'onecolumn');

  const next = patchedPage(now, patch, standard);
  if (!next) return null;
  // The class alone does not set the size of the PDF page.
  const load = !now.geometry && ('paper' in patch || 'landscape' in patch || sides.some(side => !same(now[side], next[side])));
  if (load) addLine('\\usepackage{geometry}');
  if (now.geometry) {
    setPaper();
    setMargins();
  }
  if (!same(now.spacing, next.spacing)) {
    const value = String(round(next.spacing));
    if (now.spacingAt) replace(now.spacingAt, now.spacingAt.command ? `\\setstretch{${value}}` : value);
    else addLine(`\\${now.setspace ? 'setstretch' : 'linespread'}{${value}}`);
  }
  return start === Infinity ? null : { start, end: page.begin - tail, text: head.slice(start, head.length - tail) };

  function setPaper() {
    const { paper, paperwidth, paperheight } = now.set;
    const custom = [paperwidth, paperheight].filter(Boolean).sort((a, b) => a.start - b.start);
    if (next.paper === 'custom') {
      if (now.paper === 'custom' && same(now.width, next.width) && same(now.height, next.height)) return;
      if (custom.length < 2) {
        const text = `paperwidth=${inches(next.width)},paperheight=${inches(next.height)}`;
        const place = custom[0] ?? (paper?.inClass ? null : paper);
        if (place) replace(place, text);
        else addGeometry(text, true);
      }
      // A landscape option can exchange the two.
      const [width, height] = now.swap ? [next.height, next.width] : [next.width, next.height];
      for (const [key, value] of [['paperwidth', width], ['paperheight', height]]) {
        const option = now.set[key];
        if (!same(option.value, value)) splice(option.valueStart, option.end, inches(value));
      }
      return;
    }
    if (now.paper !== next.paper) {
      const place = custom.at(-1) ?? paper;
      const pair = custom.length === 2 && /^\s*,\s*$/.test(head.slice(custom[0].end, custom[1].start));
      if (pair) splice(custom[0].start, custom[1].end, next.paper);
      else if (place) replace(place, next.paper);
      else addGeometry(next.paper, true);
    }
    while (now.landscape !== next.landscape) {
      const { orientation } = now.set;
      const wanted = next.landscape ? 'landscape' : 'portrait';
      if (!orientation) addGeometry(wanted, true);
      else if (orientation.inClass) dropClassOption(orientation.key, wanted);
      else replace(orientation, wanted);
    }
  }

  function setMargins() {
    const moved = side => !same(now[side], next[side]);
    const decides = option => sides.filter(side => now.set[side] === option).map(side => next[side]);
    const stale = option => {
      const values = option ? decides(option) : [];
      return values.length && !same(option.value, values[0]) && values.every(value => same(value, values[0]));
    };
    for (let option; (option = sides.map(side => now.set[side]).find(stale));) {
      splice(option.valueStart, option.end, inches(decides(option)[0]));
    }
    // Giving one margin can move the opposite one that geometry was computing, so look again.
    let missing = load ? sides : sides.filter(moved);
    for (; missing.length; missing = sides.filter(moved)) {
      addGeometry(missing.map(side => `${side}=${inches(next[side])}`).join(','));
    }
  }
}
