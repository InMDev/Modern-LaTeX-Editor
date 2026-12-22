// The visual grammar only accepts literal drawing commands. Keep every editable number's source range.
const begin = '\\begin{tikzpicture}';
const end = '\\end{tikzpicture}';
const number = '[+-]?(?:\\d{1,4}(?:\\.\\d{0,8})?|\\.\\d{1,8})';
const name = '[A-Za-z][A-Za-z0-9_-]{0,39}';
const point = '\\(\\s*(' + number + ')\\s*,\\s*(' + number + ')\\s*\\)';
const identifier = '\\((' + name + ')\\)';
const coord = new RegExp(point, 'dy');
const reference = new RegExp(identifier, 'dy');
const radius = new RegExp('\\(\\s*(' + number + ')(?:cm)?\\s*\\)', 'dy');
const radii = new RegExp('\\(\\s*(' + number + ')(?:cm)?\\s+and\\s+(' + number + ')(?:cm)?\\s*\\)', 'dy');
const minimum = new RegExp('^minimum size\\s*=\\s*(' + number + ')cm$', 'd');
const axisLabel = /node\s*\[\s*(left|right|above|below)\s*\]\s*\{([a-zA-Z0-9 .,:+-]{1,40}|\$[a-zA-Z]\$)\}/dy;
const label = /\{([a-zA-Z0-9 .,!?():+-]{0,80}|\$[A-Za-z]\$)\}/dy;
const gap = /(?:\s+|%[^\r\n]*)*/y;
const space = /\s*/y;
const options = /\[([^\[\]{}%\\]*)\]/dy;
const colors = new Map(Object.entries({
  black: '#000', white: '#fff', red: '#f00', blue: '#00f', green: '#0f0',
  yellow: '#ff0', cyan: '#0ff', magenta: '#f0f', gray: '#808080', orange: '#ff8000',
}));
const widths = { 'thin': 0.014, 'thick': 0.028, 'very thick': 0.042, 'ultra thick': 0.056 };
const sourceLimit = 32768;
const coordinateLimit = 100;
export const tikzElementLimit = 150;
const bounded = n => Number.isFinite(n) && Math.abs(n) <= coordinateLimit;
const token = (match, i) => ({ value: Number(match[i]), range: match.indices[i] });

function styleFor(command, match) {
  const node = command === 'node';
  const style = { stroke: command === 'draw' || command === 'filldraw' ? '#000' : 'none',
    fill: command.startsWith('fill') ? '#000' : 'none', text: '#000', width: widths.thin,
    shape: 'rectangle', arrows: '', minSize: 0 };
  if (!match) return style;
  let offset = match.indices[1][0];
  for (const part of match[1].split(',')) {
    const opt = part.trim();
    const start = offset + part.indexOf(opt);
    offset += part.length + 1;
    if (!opt) continue;
    if (colors.has(opt)) {
      const color = colors.get(opt);
      style.text = color;
      if (style.stroke !== 'none') style.stroke = color;
      if (style.fill !== 'none') style.fill = color;
      style.color = color;
    } else if (node && ['circle', 'rectangle'].includes(opt)) style.shape = opt;
    else if (opt === 'draw') style.stroke = style.color || '#000';
    else if (opt === 'fill') style.fill = style.color || '#000';
    else if (Object.hasOwn(widths, opt)) style.width = widths[opt];
    else if (!node && ['->', '<-', '<->'].includes(opt)) style.arrows = opt;
    else if (/^(?:fill|draw|text)\s*=/.test(opt)) {
      const [key, color, extra] = opt.split('=').map(s => s.trim());
      if (extra !== undefined || !colors.has(color) || (key === 'text' && !node)) return null;
      style[key === 'draw' ? 'stroke' : key] = colors.get(color);
    } else if (node && minimum.test(opt)) {
      const m = minimum.exec(opt);
      style.minSize = Number(m[1]);
      if (style.minSize < 0 || !bounded(style.minSize)) return null;
      style.sizeRange = m.indices[1].map(i => i + start);
    } else return null;
  }
  return style;
}

export function parseTikz(source) {
  if (source.length > sourceLimit || !source.startsWith(begin) || !source.endsWith(end)) return null;
  let at = begin.length;
  const stop = source.length - end.length;
  function take(pattern) {
    pattern.lastIndex = at;
    const match = pattern.exec(source);
    if (match) at = pattern.lastIndex;
    return match;
  }
  const elements = [];
  const nodes = new Map();
  function coordinate(allowName = false) {
    take(space);
    const xy = take(coord);
    if (xy && xy.slice(1).every(n => bounded(Number(n)))) {
      return { x: token(xy, 1), y: token(xy, 2) };
    }
    if (!xy && allowName) {
      const ref = take(reference);
      const node = ref && nodes.get(ref[1]);
      if (node) return { ...node.a, node };
    }
    return null;
  }
  while (true) {
    take(gap);
    if (at === stop) break;
    const start = at;
    const command = take(/\\(node|filldraw|draw|fill)\b/y)?.[1];
    if (!command || elements.length >= tikzElementLimit) return null;
    take(space);
    const optionMatch = take(options);
    const style = styleFor(command, optionMatch);
    if (!style) return null;
    const item = { kind: command, start, style, optionEnd: optionMatch ? at - 1 : start + command.length + 1, hasOptions: !!optionMatch };
    take(space);
    if (command === 'node') {
      const id = take(reference)?.[1];
      if (id && nodes.has(id)) return null;
      take(space);
      if (!take(/at\b/y)) return null;
      item.a = coordinate();
      take(space);
      const text = take(label);
      if (!item.a || !text) return null;
      item.mathLabel = text[1].startsWith('$');
      item.label = item.mathLabel ? text[1].slice(1, -1) : text[1];
      item.labelRange = text.indices[1];
      item.name = id;
      if (id) nodes.set(id, item);
    } else {
      item.a = coordinate(true);
      take(space);
      const op = take(/--|edge\b|rectangle\b|circle\b|ellipse\b/y)?.[0];
      if (!item.a || !op) return null;
      item.kind = op === '--' || op === 'edge' ? 'line' : op;
      if (item.kind !== 'line' && (style.arrows || item.a.node)) return null;
      if (item.kind === 'line' && (style.fill !== 'none' || command !== 'draw')) return null;
      take(space);
      if (op === 'circle' || op === 'ellipse') {
        const dims = take(op === 'circle' ? radius : radii);
        if (!dims || !dims.slice(1).every(n => Number(n) > 0 && bounded(Number(n)))) return null;
        item.rx = token(dims, 1);
        item.ry = op === 'ellipse' ? token(dims, 2) : item.rx;
      } else {
        item.b = coordinate(item.kind === 'line');
        if (!item.b || (item.a.node && item.a.node === item.b.node)) return null;
      }
    }
    take(space);
    if (item.kind === 'line') {
      const caption = take(axisLabel);
      if (caption) {
        item.caption = { side: caption[1], text: caption[2].replace(/\$/g, '') };
        take(space);
      }
    }
    if (!take(/;/y)) return null;
    item.end = at;
    elements.push(item);
  }
  return { source, elements, nodes, stop };
}

function applyEdits(source, edits) {
  const original = source;
  for (const [from, to, text] of edits.sort((a, b) => b[0] - a[0])) {
    source = source.slice(0, from) + text + source.slice(to);
  }
  return source.length <= sourceLimit ? source : original;
}
const format = n => String(Math.round(n * 1000) / 1000);

export function changeTikz(model, index, action, dx = 0, dy = 0) {
  const item = model.elements[index];
  if (!item) return model.source;
  if (action === 'delete') {
    // Named paths depend on their nodes. Remove their statements in the same undo step.
    const all = model.elements.filter(el => el === item || el.a.node === item || el.b?.node === item);
    return applyEdits(model.source, all.map(el => [el.start, el.end, '']));
  }
  if (action === 'label') {
    if (item.kind !== 'node' || typeof dx !== 'string' || !/^(?:[a-zA-Z0-9 .,!?():+-]{0,80}|\$[A-Za-z]\$)$/.test(dx)) return model.source;
    return applyEdits(model.source, [[...item.labelRange, dx]]);
  }
  const edits = [];
  const shift = (field, d, min = -coordinateLimit) => {
    if (!Number.isFinite(d) || !d) return;
    const value = Math.max(min, Math.min(coordinateLimit, field.value + d));
    if (bounded(value) && +format(value) !== field.value) edits.push([...field.range, format(value)]);
  };
  const move = p => { shift(p.x, dx); shift(p.y, dy); };
  if (action === 'move') {
    move(item.a);
    if (item.b) move(item.b);
  } else if (action === 'resize') {
    const horizontal = Math.abs(dx) >= Math.abs(dy);
    const radial = horizontal ? dx : dy;
    if (item.b) move(item.b);
    else if (item.rx) {
      shift(item.rx, item.rx === item.ry ? radial : dx, 0.05);
      if (item.ry !== item.rx) shift(item.ry, dy, 0.05);
    } else {
      const size = Math.max(0.05, Math.min(coordinateLimit, nodeSize(item)[horizontal ? 0 : 1] + 2 * radial));
      if (!bounded(size) || !radial) return model.source;
      if (item.style.sizeRange) edits.push([...item.style.sizeRange, format(size)]);
      else {
        const opt = 'minimum size=' + format(size) + 'cm';
        edits.push([item.optionEnd, item.optionEnd, item.hasOptions ? ',' + opt : '[' + opt + ']']);
      }
    }
  }
  return applyEdits(model.source, edits);
}

export function addTikz(model, kind, from, to) {
  if (model.elements.length >= tikzElementLimit) return model.source;
  let n = 1;
  while (model.nodes.has('n' + n)) n++;
  const commands = {
    node: `\\node[draw] (n${n}) at (0,0) {Node ${n}};`,
    line: '\\draw (0,0) -- (2,1);',
    rectangle: '\\draw (0,0) rectangle (2,1);',
    circle: '\\draw (0,0) circle (1cm);',
    ellipse: '\\draw (0,0) ellipse (1cm and 0.5cm);',
  };
  const newline = model.source.match(/\r\n?|\n/)?.[0] || '\n';
  if (kind === 'axes' && model.elements.length + 2 <= tikzElementLimit) {
    commands.axes = '\\draw[->] (0,0) -- (3,0) node[right] {x};' + newline + '\\draw[->] (0,0) -- (0,2) node[above] {y};';
  }
  const command = kind === 'edge' && from !== to && model.nodes.has(from) && model.nodes.has(to)
    ? `\\draw[->] (${from}) -- (${to});` : commands[kind];
  if (typeof command !== 'string') return model.source;
  const before = model.source.slice(0, model.stop);
  const next = before + (/[\r\n]$/.test(before) ? '' : newline) + command + newline + end;
  return next.length <= sourceLimit ? next : model.source;
}

export function nodeSize(el) {
  // Default 10pt TeX text plus two inner seps. Glyph metrics vary with the document font.
  const w = 0.234 + 0.175 * el.label.trim().replace(/\s+/g, ' ').length;
  const h = 0.50;
  if (el.style.shape === 'circle') {
    const diameter = Math.max(Math.hypot(w, h), el.style.minSize);
    return [diameter, diameter];
  }
  return [Math.max(w, el.style.minSize), Math.max(h, el.style.minSize)];
}
