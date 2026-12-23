// Paragraph formatting has two spellings: inline CSS on the page and one TeX group around the paragraph, for example
// {\leftskip=0.5in\rightskip=1in\parskip=12pt\relax
// \noindent\hspace*{-0.25in}Text
// \par\vspace{6pt}}
const FIELDS = {
  before: ['margin-top', 'pt'],
  right: ['margin-right', 'in'],
  after: ['margin-bottom', 'pt'],
  left: ['margin-left', 'in'],
  firstLine: ['text-indent', 'in'],
};
const LIMIT = { in: 20, pt: 1440 };
// 1px = 0.75pt, as everywhere in the editor. An ex is that of Computer Modern.
const PX_PER_UNIT = { px: 1, pt: 4 / 3, in: 96, cm: 96 / 2.54, mm: 96 / 25.4 };
const EM_PER_UNIT = { em: 1, rem: 1, ex: 0.43 };

const round = (number) => Math.round(number * 1000) / 1000 || 0;
const isHeading = (element) => /^H[1-4]$/.test(element.tagName);
const parseLength = (css) => {
  const m = /^(-?(?:\d+|\d*\.\d+))\s*(px|pt|em|ex|rem|cm|mm|in)$/i.exec(String(css || '').trim());
  return m && Number.isFinite(Number(m[1])) ? { number: Number(m[1]), unit: m[2].toLowerCase() } : null;
};

export function cssLengthToTex(css) {
  const length = parseLength(css);
  if (!length || Math.abs(length.number) < 1e-9) return null;
  const { number, unit } = length;
  if (unit === 'px') return `${round(number * 0.75)}pt`;
  return `${round(number)}${unit === 'rem' ? 'em' : unit}`;
}

function readField(element, field) {
  const [property, unit] = FIELDS[field];
  const css = element.style.getPropertyValue(property);
  const length = /^-?0(?:\.0*)?$/.test(css) ? { number: 0, unit: 'px' } : parseLength(css);
  if (!length) return null;
  const scale = PX_PER_UNIT[length.unit]
    ?? EM_PER_UNIT[length.unit] * (parseFloat(getComputedStyle(element).fontSize) || 10 * PX_PER_UNIT.pt);
  const value = round(length.number * scale / PX_PER_UNIT[unit]);
  return !value && (field === 'left' || field === 'right') ? null : value;
}

// Inches for the indents and points for the spacing; null when the element does not set the field itself.
export function readParagraphFormat(element) {
  return Object.fromEntries(Object.keys(FIELDS).map((field) => [field, readField(element, field)]));
}

export function writeParagraphFormat(element, patch) {
  for (const [field, [property, unit]] of Object.entries(FIELDS)) {
    if (patch[field] === undefined || Number.isNaN(Number(patch[field]))) continue;
    // \section starts its own first line.
    if (field === 'firstLine' && isHeading(element)) continue;
    const least = unit === 'pt' ? 0 : -LIMIT[unit];
    const value = round(Math.min(LIMIT[unit], Math.max(least, Number(patch[field]))));
    // Without an indent there is nothing to override, but zero spacing can differ from the document default.
    const unset = patch[field] === null || (!value && (field === 'left' || field === 'right'));
    if (unset) element.style.removeProperty(property);
    else element.style.setProperty(property, `${value}${unit}`);
  }
  if (!element.getAttribute('style')) element.removeAttribute('style');
}

// The TeX lengths of every field except the left indent, whose older spelling is kept by the converter.
export function paragraphTexLengths(element) {
  const lengths = {};
  for (const [field, [property, unit]] of Object.entries(FIELDS)) {
    const value = field === 'left' ? null : readField(element, field);
    if (value === null || Math.abs(value) > LIMIT[unit] || (unit === 'pt' && value < 0)) continue;
    if (field === 'firstLine' && isHeading(element)) continue;
    const tex = cssLengthToTex(element.style.getPropertyValue(property));
    lengths[field] = !value ? '0pt' : /[cm]m$/.test(tex) ? `${value}${unit}` : tex;
  }
  return lengths;
}

export const paragraphCss = (lengths) => Object.keys(FIELDS)
  .filter((field) => lengths[field]).map((field) => `${FIELDS[field][0]}: ${lengths[field]}`).join('; ');

// What \@startsection puts above each heading in the standard classes. TeX adds \parskip to it, while the page shows
// one distance, so "before" subtracts it and "after" replaces the skip below the heading.
const HEADING_SKIP = { h1: '3.5ex', h2: '3.25ex', h3: '3.25ex', h4: '3.25ex' };
// These tell the next paragraph and heading that a heading came before; the end of the group would forget them.
// Lists, quotes and alignment environments keep their own state there, so a heading inside one leaves it alone.
const HEADING_END = String.raw`\global\everypar\everypar\global\csname @afterindentfalse\endcsname`;

// The first text of a list, quote or alignment environment tells it that it has started, or TeX stops with "perhaps a
// missing \item". A heading right after another heading switches that off, and so does every run-in heading.
const listStart = (tag) => String.raw`\global\csname ${tag === 'h4' ? '@newlistfalse' : '@nobreakfalse'}\endcsname`;

export function writeParagraphGroup(body, tag, { left, right, firstLine, before, after }, relative = {}) {
  const skip = HEADING_SKIP[tag];
  const set = (name, length, add) => (!length ? '' : add ? `\\advance\\${name} by ${length}` : `\\${name}=${length}`);
  const above = before && skip ? `\\dimexpr ${before}-${skip}\\relax` : before;
  const below = after && skip ? `\\dimexpr ${after}-\\lastskip\\relax` : after;
  // \paragraph is only printed by the text after it, so it needs a line of its own inside the group.
  const line = tag === 'h4' ? '\\leavevmode' : '';
  // \parindent cannot indent the first paragraph after a heading, and \\ in center would repeat it on every line.
  const first = !firstLine ? '' : firstLine === '0pt' ? '\\noindent ' : `\\noindent\\hspace*{${firstLine}}`;
  return `{${set('leftskip', left, relative.left)}${set('rightskip', right, relative.right)}${set('parskip', above)}\\relax${relative.startsList ? listStart(tag) : ''}\n`
    + `${first}${body}${line}\n\\par${skip && !relative.inList ? HEADING_END : ''}${below ? `\\vspace{${below}}` : ''}}`;
}

const SPACE = String.raw`(?:\d+|\d*\.\d+)(?:pt|in|em|ex)`;
const HEAD = new RegExp(String.raw`\{(?:\\(leftskip=|advance\\leftskip by )(-?${SPACE}))?(?:\\(rightskip=|advance\\rightskip by )(-?${SPACE}))?`
  + String.raw`(?:\\parskip=(?:(${SPACE})|\\dimexpr (${SPACE})-3\.2?5ex\\relax))?\\relax(?![A-Za-z@])(\\global\\csname @(?:nobreak|newlist)false\\endcsname)?\s*`
  + String.raw`(?:(\\noindent)(?:\\hspace\*\{(-?${SPACE})\}|(?![A-Za-z@])\s*))?`, 'y');
const TAIL = new RegExp(String.raw`(\\leavevmode\s*)?(?<=(?:^|[^\\])(?:\\\\)*)\\par(${HEADING_END.replace(/\\/g, '\\$&')})?`
  + String.raw`(?:\\vspace\{(?:(${SPACE})|\\dimexpr (${SPACE})-\\lastskip\\relax)\})?\s*$`);

// The group at `open` when it has exactly the form above. A group with only a left indent is not reported: its older,
// looser form is matched by the converter. `endOf` finds the closing brace.
export function paragraphGroupAt(source, open, endOf) {
  HEAD.lastIndex = open;
  const head = HEAD.exec(source);
  if (!head) return null;
  const body = HEAD.lastIndex;
  const end = endOf(open);
  const tail = end > body ? TAIL.exec(source.slice(body, end)) : null;
  if (!tail) return null;
  const [, leftOp, left, rightOp, right, parskip, above, startsList, noindent, hspace] = head;
  const [, leavevmode, everypar, vspace, below] = tail;
  if (!right && !parskip && !above && !startsList && !noindent && !everypar && !vspace && !below) return null;
  const lengths = { left, right, firstLine: noindent && (hspace || '0pt'), before: parskip || above, after: vspace || below };
  const heading = everypar || above || below || leavevmode || startsList;
  // Headings and paragraphs use different spellings; a mixture was written by hand.
  if (heading && (parskip || vspace || noindent)) return null;
  return {
    body, tail: body + tail.index, end: end + 1,
    group: { lengths, heading: Boolean(heading), leavevmode: Boolean(leavevmode), relative: { left: leftOp?.startsWith('adv'), right: rightOp?.startsWith('adv') } },
  };
}
